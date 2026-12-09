/*
 * Detach puts back everything the ERP wrote, whatever was done to it since: the ERP is
 * transient and owns what it writes (owner, 2026-09-23). What it must not do is overwrite an
 * Admin edit SILENTLY (AB-83, owner 2026-10-27): the answer names each value that no longer
 * held what the ERP wrote, so the SC knows what the reset took away.
 */
import {
  recordCompanyWrite,
  recordProductWrite,
  resetLedgerClient,
  revertLedger,
} from "#lib/ledger";

function memoryState() {
  const store = new Map();
  return {
    delete: vi.fn((k) => Promise.resolve(store.delete(k))),
    get: vi.fn((k) =>
      Promise.resolve(store.has(k) ? { value: store.get(k) } : undefined),
    ),
    put: vi.fn((k, v) => Promise.resolve(store.set(k, v))),
  };
}

const writers = () => ({
  creditLimit: vi.fn(async () => true),
  customAttributes: vi.fn(async () => true),
  name: vi.fn(async () => true),
  price: vi.fn(async () => true),
  status: vi.fn(async () => true),
  stock: vi.fn(async () => true),
});

/** A reader answering each entry from a table keyed `kind:id:field[:source]`. */
function readerOf(table) {
  return vi.fn((entries) => {
    const found = new Map();
    for (const entry of entries) {
      const key = [entry.kind, entry.id, entry.field, entry.source]
        .filter((part) => part !== undefined)
        .join(":");
      if (key in table) {
        found.set(entry, table[key]);
      }
    }
    return Promise.resolve(found);
  });
}

describe("Given values the ERP wrote and an Admin edit to some of them since", () => {
  beforeEach(async () => {
    resetLedgerClient(memoryState());
    await recordProductWrite({
      after: 89,
      before: 120,
      field: "price",
      sku: "A1",
    });
    await recordProductWrite({
      after: "ERP wording",
      before: "Commerce wording",
      field: "name",
      sku: "A1",
    });
    await recordProductWrite({
      after: 5,
      before: 10,
      extra: { source: "east" },
      field: "stock",
      sku: "B1",
    });
    await recordCompanyWrite({
      after: 500,
      before: 100,
      companyId: 7,
      extra: { creditId: 9 },
      field: "creditLimit",
    });
  });

  test("Then every value is still put back and the edited ones are named", async () => {
    const w = writers();
    const readCurrent = readerOf({
      "company:7:creditLimit": 750,
      "product:A1:name": "ERP wording",
      "product:A1:price": 95,
      "product:B1:stock:east": 5,
    });

    const result = await revertLedger(w, undefined, { readCurrent });

    expect(w.price).toHaveBeenCalledWith("A1", 120);
    expect(w.name).toHaveBeenCalledWith("A1", "Commerce wording");
    expect(w.stock).toHaveBeenCalledWith("B1", "east", 10);
    expect(w.creditLimit).toHaveBeenCalledWith("7", 9, 100);
    expect(result.reverted).toBe(4);
    expect(result.editedSince).toEqual([
      { field: "price", found: 95, id: "A1", kind: "product", wrote: 89 },
      {
        field: "creditLimit",
        found: 750,
        id: "7",
        kind: "company",
        wrote: 500,
      },
    ]);
  });

  test("Then the current values are read once, before anything is written back", async () => {
    const w = writers();
    const order = [];
    w.price.mockImplementation(async () => order.push("write"));
    const readCurrent = vi.fn(() => {
      order.push("read");
      return Promise.resolve(new Map());
    });

    await revertLedger(w, undefined, { readCurrent });

    expect(readCurrent).toHaveBeenCalledTimes(1);
    expect(readCurrent.mock.calls[0][0]).toHaveLength(4);
    expect(order).toEqual(["read", "write"]);
  });

  test("Then a number Commerce answers as text is the same number", async () => {
    const result = await revertLedger(writers(), undefined, {
      readCurrent: readerOf({ "product:A1:price": "89.00" }),
    });

    expect(result.editedSince).toEqual([]);
  });

  test("Then a value that could not be read is not reported as edited", async () => {
    const result = await revertLedger(writers(), undefined, {
      readCurrent: readerOf({ "product:A1:price": undefined }),
    });

    expect(result.editedSince).toEqual([]);
  });

  // The check is a report, not a gate: a reset must not stop because Commerce would not answer.
  test("Then a reader that fails leaves the revert whole and reports nothing", async () => {
    const w = writers();

    const result = await revertLedger(w, undefined, {
      readCurrent: vi.fn(() => Promise.reject(new Error("Commerce timed out"))),
    });

    expect(result).toEqual({ editedSince: [], failed: [], reverted: 4 });
  });

  // Detach answers within 60 seconds or not at all: a slow check must not eat the writes' time.
  test("Then a reader slower than its time limit is given up on, and the revert goes ahead", async () => {
    vi.useFakeTimers();
    try {
      const w = writers();
      const pending = revertLedger(w, undefined, {
        // Commerce answering only after the whole 60 seconds detach has.
        readCurrent: vi.fn(
          () =>
            new Promise((resolve) => setTimeout(resolve, 60_000, new Map())),
        ),
      });

      await vi.advanceTimersByTimeAsync(10_000);
      const result = await pending;

      expect(result).toEqual({ editedSince: [], failed: [], reverted: 4 });
      expect(w.price).toHaveBeenCalledWith("A1", 120);
    } finally {
      vi.useRealTimers();
    }
  });

  test("Then an edited value whose revert failed is not named: the edit is still there", async () => {
    const w = writers();
    w.price.mockRejectedValueOnce(new Error("locked"));

    const result = await revertLedger(w, undefined, {
      readCurrent: readerOf({ "product:A1:price": 95 }),
    });

    expect(result.failed).toEqual([
      { error: "locked", field: "price", id: "A1" },
    ]);
    expect(result.editedSince).toEqual([]);
  });

  test("Then without a reader nothing is compared", async () => {
    expect(await revertLedger(writers())).toEqual({
      editedSince: [],
      failed: [],
      reverted: 4,
    });
  });

  test("Then one ERP's revert reads only that ERP's entries", async () => {
    resetLedgerClient(memoryState());
    await recordProductWrite({
      after: 89,
      before: 120,
      erpId: "contoso",
      field: "price",
      sku: "A1",
    });
    await recordProductWrite({
      after: 40,
      before: 50,
      erpId: "fabrikam",
      field: "price",
      sku: "C1",
    });
    const readCurrent = readerOf({ "product:A1:price": 91 });

    const result = await revertLedger(writers(), "contoso", { readCurrent });

    expect(readCurrent.mock.calls[0][0].map((e) => e.id)).toEqual(["A1"]);
    expect(result.editedSince).toEqual([
      { field: "price", found: 91, id: "A1", kind: "product", wrote: 89 },
    ]);
  });
});

describe("Given the credit attributes the ERP wrote on a company", () => {
  const wrote = [
    { attribute_code: "erp_credit_contoso", value: "500" },
    { attribute_code: "erp_note", value: "kept" },
  ];
  beforeEach(async () => {
    resetLedgerClient(memoryState());
    await recordCompanyWrite({
      after: wrote,
      before: [],
      companyId: 7,
      field: "customAttributes",
    });
  });

  test("Then an attribute added beside them is not an edit to what the ERP wrote", async () => {
    const result = await revertLedger(writers(), undefined, {
      readCurrent: readerOf({
        "company:7:customAttributes": [
          { attribute_code: "other", value: "x" },
          ...[...wrote].reverse(),
        ],
      }),
    });

    expect(result.editedSince).toEqual([]);
  });

  test("Then a changed attribute the ERP wrote is named", async () => {
    const now = [
      { attribute_code: "erp_credit_contoso", value: "900" },
      { attribute_code: "erp_note", value: "kept" },
    ];
    const result = await revertLedger(writers(), undefined, {
      readCurrent: readerOf({ "company:7:customAttributes": now }),
    });

    expect(result.editedSince).toEqual([
      {
        field: "customAttributes",
        found: now,
        id: "7",
        kind: "company",
        wrote,
      },
    ]);
  });
});
