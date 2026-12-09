/*
 * The router, Phase B slice B1: with several ERPs, each order line goes to the ERP that owns
 * its product, and each ERP is sent its part once. Ownership is the ERP's own setting, read
 * through the one ownership rule the integration has (lib/structure.js); by default a product
 * belongs to the ERP whose id its `erp_owner` attribute holds (design v1 §2, §3.2).
 */
import { orderPartsKey, resetOrderPartsClient } from "#lib/order-parts";
import { OWNS, ownsLine, ownsSku } from "#lib/structure";
import { routeOrder, splitLines } from "#router/route-order";

/** Two ERPs of the demo kind, each owning the products whose erp_owner names it. */
const ERPS = [
  {
    adapter: "demo-erp",
    connection: { baseUrl: "https://a.example" },
    id: "brand-a",
    name: "Brand A ERP",
  },
  {
    adapter: "demo-erp",
    connection: { baseUrl: "https://b.example" },
    id: "brand-b",
    name: "Brand B ERP",
  },
];

/** Which ERP each SKU names in its erp_owner attribute. */
const OWNER = { CAB1: "brand-a", CAB2: "brand-a", SIGN1: "brand-b" };

const ORDER = {
  base_currency_code: "USD",
  base_grand_total: 300,
  increment_id: "000000042",
  items: [
    { base_price: 100, item_id: 1, qty_ordered: 1, sku: "CAB1" },
    { base_price: 50, item_id: 2, qty_ordered: 2, sku: "SIGN1" },
    { base_price: 100, item_id: 3, qty_ordered: 1, sku: "CAB2" },
    { item_id: 4, parent_item_id: 3, sku: "CAB2" },
  ],
  store_id: 3,
};

function memoryState() {
  const store = new Map();
  return {
    get: vi.fn(async (k) =>
      store.has(k) ? { value: store.get(k) } : undefined,
    ),
    put: vi.fn(async (k, v) => store.set(k, v)),
    store,
  };
}

function deps(owner = OWNER) {
  let n = 0;
  return {
    addNote: vi.fn(async () => ({})),
    erp: {
      createOrder: vi.fn((params) => {
        n += 1;
        return Promise.resolve({
          data: { number: `${params.ERP_BASE_URL}#${n}` },
          ok: true,
          status: 201,
        });
      }),
    },
    findOrder: vi.fn(async () => ({
      entityId: 41,
      extOrderId: null,
      storeId: 3,
    })),
    logger: { warn: vi.fn() },
    // The real ownership rule, over a fake product read.
    ownsSku: (p, sku, settings) =>
      ownsSku(p, sku, settings, {
        productAttributes: async () =>
          owner[sku] ? { erp_owner: owner[sku] } : {},
        sourceCodesOf: async () => [],
      }),
    setExtOrderId: vi.fn(async () => ({})),
    settingsFor: vi.fn(async () => ({
      orders_hold_offline: true,
      orders_send: true,
    })),
  };
}

const sentLines = (d) =>
  d.erp.createOrder.mock.calls.map(([params, body]) => ({
    erp: params.ERP_BASE_URL,
    skus: body.lines.map((l) => l.sku),
  }));

let state;
beforeEach(() => {
  state = memoryState();
  resetOrderPartsClient(state);
});

describe("Given a mixed order and two ERPs", () => {
  test("Then it splits into one part per owning ERP, each holding only its lines, each sent once", async () => {
    const d = deps();
    const result = await routeOrder({}, ORDER, d, ERPS);

    expect(sentLines(d)).toEqual([
      { erp: "https://a.example", skus: ["CAB1", "CAB2"] },
      { erp: "https://b.example", skus: ["SIGN1"] },
    ]);
    expect(result.outcome).toBe("sent");
    const stored = JSON.parse(state.store.get(orderPartsKey("000000042")));
    expect(stored.parts["brand-a"]).toMatchObject({
      skus: ["CAB1", "CAB2"],
      status: "sent",
    });
    expect(stored.parts["brand-b"]).toMatchObject({
      skus: ["SIGN1"],
      status: "sent",
    });
  });

  // AB-81 (owner 2026-10-22): the shipping goes with the lines, by value, so each ERP bills its
  // share and the parts add up to what the buyer was charged.
  test("Then the order's shipping is split by each part's value, to the cent, and each part bills its share and keeps it", async () => {
    const d = deps();
    // Shipping 10.00, 0.50 off by a shipping discount, plus 0.50 tax: 10.00, from Commerce's own
    // fields; the grand total also holds 3.00 of gift wrap, which is not shipping.
    const order = {
      ...ORDER,
      base_grand_total: 313,
      base_shipping_amount: 10,
      base_shipping_discount_amount: 0.5,
      base_shipping_tax_amount: 0.5,
    };
    await routeOrder({}, order, d, ERPS);

    const sent = d.erp.createOrder.mock.calls.map(([params, body]) => ({
      erp: params.ERP_BASE_URL,
      shipping: body.shipping,
      total: body.total,
    }));
    // brand-a holds 200.00 of goods, brand-b 100.00: 6.67 and 3.33 of the 10.00 shipping.
    expect(sent).toEqual([
      { erp: "https://a.example", shipping: 6.67, total: 206.67 },
      { erp: "https://b.example", shipping: 3.33, total: 103.33 },
    ]);
    const stored = JSON.parse(state.store.get(orderPartsKey("000000042")));
    expect(stored.parts["brand-a"].shipping).toBe(6.67);
    expect(stored.parts["brand-b"].shipping).toBe(3.33);
  });

  test("Then the ERP number is not written onto the Commerce order by any one part (the router decides that in B2)", async () => {
    const d = deps();
    await routeOrder({}, ORDER, d, ERPS);
    expect(d.setExtOrderId).not.toHaveBeenCalled();
  });

  test("Then a redelivered order event sends nothing new", async () => {
    const d = deps();
    await routeOrder({}, ORDER, d, ERPS);
    const again = await routeOrder({}, ORDER, d, ERPS);
    expect(d.erp.createOrder).toHaveBeenCalledTimes(2);
    expect(again.outcome).toBe("skipped");
  });

  // Live on Tailspin 2026-10-02 (order 5000000005): after the ERPs confirmed and invoiced,
  // every later order save sent each part again ("Sent to … ERP, waiting for confirmation")
  // and set its status back to sending/sent, losing "invoiced".
  test.each(["confirmed", "shipped", "invoiced", "held", "cancelled"])(
    "Then a part its ERP has already moved to %s is not sent again on a later save, and keeps its status",
    async (moved) => {
      const d = deps();
      await routeOrder({}, ORDER, d, ERPS);
      const key = orderPartsKey("000000042");
      const record = JSON.parse(state.store.get(key));
      record.parts["brand-b"].status = moved;
      state.store.set(key, JSON.stringify(record));

      await routeOrder({}, ORDER, d, ERPS);

      expect(d.erp.createOrder).toHaveBeenCalledTimes(2);
      expect(JSON.parse(state.store.get(key)).parts["brand-b"].status).toBe(
        moved,
      );
    },
  );

  test("Then a part the ERP could not take is sent again on redelivery, and the part already sent is not", async () => {
    const d = deps();
    d.erp.createOrder
      .mockResolvedValueOnce({ data: { number: "A-1" }, ok: true, status: 201 })
      .mockResolvedValueOnce({
        data: { errorMessage: "offline" },
        ok: false,
        status: 503,
      });
    const first = await routeOrder({}, ORDER, d, ERPS);
    expect(first).toMatchObject({ outcome: "held", statusCode: 503 });

    await routeOrder({}, ORDER, d, ERPS);
    expect(sentLines(d).map((s) => s.erp)).toEqual([
      "https://a.example",
      "https://b.example",
      "https://b.example",
    ]);
  });
});

describe("Given lines no ERP or two ERPs claim", () => {
  test("Then a line no ERP owns is held back and recorded, and the rest are sent", async () => {
    const d = deps({ CAB1: "brand-a", CAB2: "brand-a" });
    const result = await routeOrder({}, ORDER, d, ERPS);
    expect(sentLines(d)).toEqual([
      { erp: "https://a.example", skus: ["CAB1", "CAB2"] },
    ]);
    expect(
      JSON.parse(state.store.get(orderPartsKey("000000042"))).unrouted,
    ).toEqual(["SIGN1"]);
    expect(result.message).toContain("SIGN1 belongs to no ERP");
  });

  test("Then a SKU two ERPs claim is a setup error, recorded and sent to neither", async () => {
    const d = deps();
    const claimAll = ERPS.map((e) => ({
      ...e,
      settings: { structure_owns: OWNS.ALL },
    }));
    const result = await routeOrder({}, ORDER, d, claimAll);
    expect(d.erp.createOrder).not.toHaveBeenCalled();
    const stored = JSON.parse(state.store.get(orderPartsKey("000000042")));
    expect(stored.conflicts).toEqual([
      { erps: ["brand-a", "brand-b"], sku: "CAB1" },
      { erps: ["brand-a", "brand-b"], sku: "SIGN1" },
      { erps: ["brand-a", "brand-b"], sku: "CAB2" },
    ]);
    expect(result.outcome).toBe("dropped");
  });
});

describe("Given an order not yet saved (the placement check's payload)", () => {
  // Before Commerce saves the order its lines carry no item_id (measured 2026-10-02 on
  // Tailspin: the placement check sent a Tailspin cabinet AND a Wingtip sign to Wingtip
  // alone, because every line keyed to the same missing id and the last owner won).
  const UNSAVED = {
    items: [
      { base_price: 100, qty_ordered: 1, sku: "CAB1" },
      { base_price: 50, qty_ordered: 2, sku: "SIGN1" },
    ],
  };
  const readOwner = (p, sku, settings) =>
    ownsSku(p, sku, settings, {
      productAttributes: async (_p, s) => ({ erp_owner: OWNER[s] }),
      sourceCodesOf: async () => [],
    });

  test("Then each line still goes to the ERP that owns it", async () => {
    const { byErp } = await splitLines({}, UNSAVED, ERPS, {
      ownsSku: readOwner,
    });
    expect([...byErp.keys()]).toEqual(["brand-a", "brand-b"]);
    expect(byErp.get("brand-a").map((l) => l.sku)).toEqual(["CAB1"]);
    expect(byErp.get("brand-b").map((l) => l.sku)).toEqual(["SIGN1"]);
  });
});

/*
 * AB-64 (owner, 2026-10-02): an ERP may own the products sold on named websites; an order
 * comes from one website, and a product rule beats a website rule.
 */
describe("Given ERP A owning website base and ERP B owning products by attribute", () => {
  const BY_WEBSITE = [
    {
      ...ERPS[0],
      settings: { structure_owns: "websites", structure_owns_websites: "base" },
    },
    ERPS[1],
  ];
  /** SIGN1 is tagged for B; the cabinets are tagged for no one. */
  const TAGS = { SIGN1: "brand-b" };
  const readLine = (p, sku, settings, websiteCode) =>
    ownsLine(p, { sku, websiteCode }, settings, {
      productAttributes: async (_p, s) =>
        TAGS[s] ? { erp_owner: TAGS[s] } : {},
      sourceCodesOf: async () => [],
      // The products themselves are sold on eu only: the ORDER's website must decide.
      websiteCodesOf: async () => ["eu"],
    });
  const websiteCodeOf = vi.fn(async (_p, storeId) =>
    Number(storeId) === 3 ? "base" : "eu",
  );

  test("Then an order from base splits: B gets the line its attribute names, A gets the rest", async () => {
    const { byErp, unrouted, conflicts } = await splitLines(
      {},
      ORDER,
      BY_WEBSITE,
      {
        ownsSku: readLine,
        websiteCodeOf,
      },
    );
    expect(websiteCodeOf).toHaveBeenCalledWith({}, 3);
    expect(byErp.get("brand-a").map((l) => l.item_id)).toEqual([1, 3, 4]);
    expect(byErp.get("brand-b").map((l) => l.item_id)).toEqual([2]);
    expect(unrouted).toEqual([]);
    expect(conflicts).toEqual([]);
  });

  test("Then an order from another website leaves the untagged lines with no owner", async () => {
    const { byErp, unrouted } = await splitLines(
      {},
      { ...ORDER, store_id: 9 },
      BY_WEBSITE,
      { ownsSku: readLine, websiteCodeOf },
    );
    expect([...byErp.keys()]).toEqual(["brand-b"]);
    expect(unrouted).toEqual(["CAB1", "CAB2"]);
  });

  test("Then the store list is not read when no ERP owns by website", async () => {
    const read = vi.fn(async () => "base");
    await splitLines({}, ORDER, ERPS, {
      ownsSku: readLine,
      websiteCodeOf: read,
    });
    expect(read).not.toHaveBeenCalled();
  });
});

/*
 * Owner, 2026-10-09: an ERP owning `all` is the catch-all. Measured on Tailspin: Tailspin owns
 * all, Wingtip owns erp_owner=wingtip, and the Wingtip sign on an order was refused as
 * "claimed by tailspin and wingtip". Now the sign goes to Wingtip and the rest to Tailspin.
 */
describe("Given Tailspin owning all and Wingtip owning products by attribute", () => {
  const TAILSPIN_FIRST = [
    { ...ERPS[0], settings: { structure_owns: OWNS.ALL } },
    {
      ...ERPS[1],
      settings: {
        structure_owns: OWNS.ATTRIBUTE,
        structure_owns_attribute: "erp_owner=brand-b",
      },
    },
  ];

  test("Then a tagged line goes to the attribute ERP alone and the untagged lines to the catch-all, with no conflict", async () => {
    const d = deps({ SIGN1: "brand-b" });
    const result = await routeOrder({}, ORDER, d, TAILSPIN_FIRST);
    expect(sentLines(d)).toEqual([
      { erp: "https://a.example", skus: ["CAB1", "CAB2"] },
      { erp: "https://b.example", skus: ["SIGN1"] },
    ]);
    const stored = JSON.parse(state.store.get(orderPartsKey("000000042")));
    expect(stored.conflicts).toEqual([]);
    expect(stored.unrouted).toEqual([]);
    expect(result.message).not.toContain("claimed by");
  });

  test("Then an order of untagged lines only goes whole to the catch-all", async () => {
    const d = deps({});
    await routeOrder({}, ORDER, d, TAILSPIN_FIRST);
    expect(sentLines(d)).toEqual([
      { erp: "https://a.example", skus: ["CAB1", "SIGN1", "CAB2"] },
    ]);
  });
});
