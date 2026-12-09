/*
 * What Commerce holds now for the values the ERP wrote, read in bulk just before detach puts
 * them back (AB-83). A read that fails leaves its values out: they are then not compared,
 * because a value nobody read cannot be called edited.
 */
const mockGet = vi.fn();
vi.mock("#lib/commerce", async (importOriginal) => ({
  ...(await importOriginal()),
  commerceClient: vi.fn(async () => ({ get: mockGet })),
}));

import { productsNow, quantitiesNow } from "#lib/commerce-before";
import { currentValues, stockKey } from "#lib/ledger-current";

const json = (value) => ({ json: () => Promise.resolve(value) });

afterEach(() => vi.clearAllMocks());

const price = { after: 89, field: "price", id: "A1", kind: "product" };
const name = { after: "ERP", field: "name", id: "A1", kind: "product" };
const stock = {
  after: 5,
  field: "stock",
  id: "B1",
  kind: "product",
  source: "east",
};
const limit = { after: 500, field: "creditLimit", id: "7", kind: "company" };
const status = { after: 3, field: "status", id: "7", kind: "company" };
const tier = { after: {}, field: "tierPrice", id: "A1", kind: "tierPrice" };

function reads() {
  return {
    getCompany: vi.fn(async () => ({ custom_attributes: [], status: 1 })),
    getCompanyCredit: vi.fn(async () => ({ credit_limit: 750 })),
    productsNow: vi.fn(
      async () => new Map([["A1", { name: "Admin", price: 95 }]]),
    ),
    quantitiesNow: vi.fn(async () => new Map([[stockKey("B1", "east"), 7]])),
  };
}

describe("Given the entries a revert is about to put back", () => {
  test("Then each one's current value is read once per kind of record", async () => {
    const r = reads();

    const found = await currentValues(
      {},
      [price, name, stock, limit, status, tier],
      r,
    );

    expect(found.get(price)).toBe(95);
    expect(found.get(name)).toBe("Admin");
    expect(found.get(stock)).toBe(7);
    expect(found.get(limit)).toBe(750);
    expect(found.get(status)).toBe(1);
    expect(found.has(tier)).toBe(false);
    expect(r.productsNow).toHaveBeenCalledWith({}, ["A1"]);
    expect(r.quantitiesNow).toHaveBeenCalledWith({}, ["B1"]);
    expect(r.getCompany).toHaveBeenCalledTimes(1);
    expect(r.getCompanyCredit).toHaveBeenCalledTimes(1);
  });

  test("Then a read that fails leaves only its own values out", async () => {
    const r = reads();
    r.productsNow.mockRejectedValue(new Error("timeout"));
    r.getCompanyCredit.mockRejectedValue(new Error("404"));

    const found = await currentValues({}, [price, stock, limit, status], r);

    expect(found.has(price)).toBe(false);
    expect(found.has(limit)).toBe(false);
    expect(found.get(stock)).toBe(7);
    expect(found.get(status)).toBe(1);
  });

  test("Then nothing is read for a kind of record no entry names", async () => {
    const r = reads();

    await currentValues({}, [limit], r);

    expect(r.productsNow).not.toHaveBeenCalled();
    expect(r.quantitiesNow).not.toHaveBeenCalled();
  });
});

describe("Given Commerce's products and source items, read in bulk", () => {
  test("Then names and prices come from one products search by SKU", async () => {
    mockGet.mockReturnValue(
      json({
        items: [
          { name: "Admin", price: 95, sku: "A1" },
          { name: "No price", price: null, sku: "A2" },
        ],
        total_count: 2,
      }),
    );

    const found = await productsNow({}, ["A1", "A2"]);

    expect(found.get("A1")).toEqual({ name: "Admin", price: 95 });
    expect(found.get("A2")).toEqual({ name: "No price" });
    const [path, { searchParams }] = mockGet.mock.calls[0];
    expect(path).toBe("products");
    expect(searchParams).toMatchObject({
      "searchCriteria[filter_groups][0][filters][0][condition_type]": "in",
      "searchCriteria[filter_groups][0][filters][0][value]": "A1,A2",
    });
  });

  test("Then quantities are keyed by SKU and source", async () => {
    mockGet.mockReturnValue(
      json({
        items: [
          { quantity: 7, sku: "B1", source_code: "east" },
          { quantity: "2", sku: "B1", source_code: "west" },
        ],
        total_count: 2,
      }),
    );

    const found = await quantitiesNow({}, ["B1"]);

    expect(found.get(stockKey("B1", "east"))).toBe(7);
    expect(found.get(stockKey("B1", "west"))).toBe(2);
    const [path, { searchParams }] = mockGet.mock.calls[0];
    expect(path).toBe("inventory/source-items");
    expect(searchParams).toMatchObject({
      "searchCriteria[filter_groups][0][filters][0][condition_type]": "in",
      "searchCriteria[filter_groups][0][filters][0][field]": "sku",
      "searchCriteria[filter_groups][0][filters][0][value]": "B1",
    });
  });
});
