/*
 * Pair-in-a-box with two ERPs: the Move stock page offers the warehouses the ERP that owns the
 * selected products holds (Demo Builder AB-88), not the other ERP's. Each ERP is the real one,
 * in this process with its own database, so what it answers about its warehouses is its own word.
 */
const box = await vi.hoisted(async () => {
  const { createFakeCommerce } = await import("./fake-commerce.js");
  const { startErp } = await import("./erp-in-process.js");
  const { fakeState } = await import("./state.js");
  const { erpClientModule, settingsModule } = await import("./box-modules.js");
  const CONTOSO_URL = "https://contoso.example/api/v1/web/erp";
  const northwind = startErp();
  const contoso = startErp();
  const down = new Set();
  const call = async (action, request = {}) => {
    const url = request.params?.ERP_BASE_URL;
    if (down.has(url)) {
      throw new Error("connect ECONNREFUSED");
    }
    const answering = url === CONTOSO_URL ? contoso : northwind;
    return await answering.call(action, request);
  };
  return {
    CONTOSO_URL,
    commerce: createFakeCommerce(),
    contoso,
    down,
    erpClient: erpClientModule(call),
    northwind,
    settings: settingsModule(),
    state: fakeState(),
  };
});

/** The store's products: grid id → SKU, and the ERP its owner attribute names. */
const PRODUCTS = {
  1: { owner: "erp", sku: "N1" },
  2: { owner: "contoso", sku: "C1" },
  3: { owner: null, sku: "ORPHAN" },
};
const SOURCES = [
  ["default", "Default Source"],
  ["northwind", "Northwind Warehouse"],
  ["contoso", "Contoso Warehouse"],
  ["spare", "Spare Warehouse"],
];

vi.mock("@adobe/aio-lib-state", () => ({
  default: { init: async () => box.state },
}));
vi.mock("#lib/settings", () => box.settings);
vi.mock("#lib/erp", () => box.erpClient);
vi.mock("#lib/commerce", () => ({
  ...box.commerce.lib,
  listSources: async () => new Map(SOURCES),
  productAttributesOfSkus: async () =>
    new Map(
      Object.values(PRODUCTS).map(({ owner, sku }) => [
        sku,
        owner ? { erp_owner: owner } : {},
      ]),
    ),
  skusForProductIds: async (_params, ids) => ids.map((id) => PRODUCTS[id].sku),
}));

import { erp } from "#lib/erp";
import { replaceErps, resetErpsClient } from "#lib/erps";
import { main } from "#src/erp/move-stock/index";

const NORTHWIND_URL = "https://northwind.example/api/v1/web/erp";
const FAILED = 500;

/** Fill one ERP with one product, stocked where `warehouses` says (code → quantity). */
async function stock(url, sku, warehouses) {
  const answer = await erp.importRecords(
    { ERP_BASE_URL: url },
    {
      products: [
        {
          listPrice: 1,
          name: sku,
          sku,
          warehouses: Object.entries(warehouses).map(([code, quantity]) => ({
            code,
            name: new Map(SOURCES).get(code),
            quantity,
          })),
        },
      ],
    },
  );
  expect(answer.ok).toBe(true);
}

const open = (productIds) => main({ __ow_method: "get", productIds });
const offered = async (productIds) =>
  (await open(productIds)).body.sources.map((s) => s.name);

beforeEach(async () => {
  box.northwind.reset();
  box.contoso.reset();
  box.state.reset();
  box.down.clear();
  resetErpsClient(box.state);
  await replaceErps([
    {
      adapter: "demo-erp",
      connection: { baseUrl: NORTHWIND_URL },
      id: "erp",
      name: "Northwind ERP",
    },
    {
      adapter: "demo-erp",
      connection: { baseUrl: box.CONTOSO_URL },
      id: "contoso",
      name: "Contoso ERP",
    },
  ]);
  await stock(NORTHWIND_URL, "N1", { default: 5, northwind: 10 });
  await stock(box.CONTOSO_URL, "C1", { contoso: 10, default: 5 });
});

describe("Pair in a box: Move stock with two ERPs on one store", () => {
  test("one ERP's products are offered its warehouses and not the other ERP's", async () => {
    expect(await offered("1")).toEqual([
      "Default Source",
      "Northwind Warehouse",
      "Spare Warehouse",
    ]);
    expect(await offered("2")).toEqual([
      "Default Source",
      "Contoso Warehouse",
      "Spare Warehouse",
    ]);
  });

  // The demo setup makes an empty warehouse for an ERP and fills it with this page: until then
  // no ERP has heard of it.
  test("a warehouse no ERP holds is offered, and is the owner's once its stock is there", async () => {
    expect(await offered("1")).toContain("Spare Warehouse");
    await stock(box.CONTOSO_URL, "C1", { spare: 15 });
    expect(await offered("1")).not.toContain("Spare Warehouse");
    expect(await offered("2")).toContain("Spare Warehouse");
  });

  // The ERP never forgets a warehouse it heard of, so stock there decides first.
  test("a wrong move put right does not leave the other ERP's warehouse on offer", async () => {
    await stock(NORTHWIND_URL, "N1", { contoso: 10, default: 5 });
    expect(await offered("1")).toContain("Contoso Warehouse");
    await stock(NORTHWIND_URL, "N1", { default: 5, northwind: 10 });
    expect(await offered("1")).not.toContain("Contoso Warehouse");
  });

  // "A quantity of each product" leaves the origin on the product with nothing in it.
  test("nor does one put right by quantity, which leaves an empty row behind", async () => {
    await stock(NORTHWIND_URL, "N1", { contoso: 0, northwind: 10 });
    expect(await offered("1")).not.toContain("Contoso Warehouse");
  });

  // Commerce's own Default Source is no ERP's: products start there, and go back to undo.
  test("Default Source is always offered, whichever ERP still has stock there", async () => {
    await stock(NORTHWIND_URL, "N1", { northwind: 15 });
    expect(await offered("1")).toEqual([
      "Default Source",
      "Northwind Warehouse",
      "Spare Warehouse",
    ]);
    box.contoso.reset();
    await stock(NORTHWIND_URL, "N1", { default: 5, northwind: 10 });
    expect(await offered("2")).toContain("Default Source");
  });

  test("an ERP's own warehouse stays its own while it is empty", async () => {
    await stock(box.CONTOSO_URL, "C1", { default: 15 });
    expect(await offered("1")).not.toContain("Contoso Warehouse");
    expect(await offered("2")).toContain("Contoso Warehouse");
  });

  test("two ERPs' products are offered only the warehouses both hold, and the answer names both", async () => {
    const { body } = await open("1,2");
    expect(body.sources.map((s) => s.name)).toEqual([
      "Default Source",
      "Spare Warehouse",
    ]);
    expect(body.owners).toEqual(["Northwind ERP", "Contoso ERP"]);
  });

  test("a product no ERP owns is offered every warehouse, as before", async () => {
    expect(await offered("3")).toHaveLength(SOURCES.length);
  });

  test("an ERP that does not answer stops the page, named, rather than lose its warehouses", async () => {
    box.down.add(box.CONTOSO_URL);
    const answer = await open("1");
    expect(answer.error.statusCode).toBe(FAILED);
    expect(answer.error.body.message).toBe(
      "Contoso ERP did not answer, so which warehouses are its own is not known. Try again when it answers.",
    );
  });
});

describe("Pair in a box: Move stock with one ERP", () => {
  test("every warehouse is offered, and the ERP is not asked", async () => {
    await replaceErps([
      {
        adapter: "demo-erp",
        connection: { baseUrl: NORTHWIND_URL },
        id: "erp",
        name: "Northwind ERP",
      },
    ]);
    box.down.add(NORTHWIND_URL);
    const { body } = await open("1");
    expect(body.sources).toHaveLength(SOURCES.length);
    expect(body.owners).toBeUndefined();
  });
});
