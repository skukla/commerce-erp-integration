/*
 * AB-81 (owner 2026-10-22): an order's shipping goes to the ERPs with its lines, so each ERP's
 * invoice carries its share and the payments add up to what the buyer was charged.
 */
import { readFileSync } from "node:fs";

import { linesTotal, shippingOf, shippingShares } from "#lib/order-amounts";

/** A real order as Commerce answers GET orders/11 (captured; see the file's _captured): its body. */
const order11 = JSON.parse(
  readFileSync(
    new URL("../fixtures/commerce/order-11.json", import.meta.url),
    "utf8",
  ),
).body;

/*
 * Commerce's own shipping figures (the order event carries them from app version 0.15.0; the
 * names are the order's own, as GET orders/{id} answers them: test/fixtures/commerce/order-11.json).
 * What the buyer paid for shipping is its amount, less its discount, plus its tax.
 */
describe("Given an order carrying Commerce's shipping fields", () => {
  test("Then shipping is the shipping amount less its discount plus its tax, whatever else the order holds", () => {
    const order = {
      // A gift wrap or store credit the grand total holds is not shipping.
      base_grand_total: 140,
      base_shipping_amount: 10,
      base_shipping_discount_amount: 2,
      base_shipping_tax_amount: 0.66,
      items: [{ base_price: 100, item_id: 1, qty_ordered: 1, sku: "A1" }],
    };
    expect(shippingOf(order)).toBe(8.66);
  });

  test("Then an order whose shipping fields are 0 has no shipping, even when its grand total is more than its lines", () => {
    const order = {
      base_grand_total: 115,
      base_shipping_amount: 0,
      base_shipping_discount_amount: 0,
      base_shipping_tax_amount: 0,
      items: [{ base_price: 100, item_id: 1, qty_ordered: 1, sku: "A1" }],
    };
    expect(shippingOf(order)).toBe(0);
  });

  test("Then the figures as Commerce answers them over REST give the order's shipping", () => {
    expect(shippingOf(order11)).toBe(20);
  });

  // Prices including tax, discount taken off them: Commerce adds back a tax compensation, which
  // the grand total holds, so the shipping the buyer paid holds it too.
  test("Then the tax compensation on a discounted tax-inclusive shipping price is part of the shipping", () => {
    const order = {
      base_shipping_amount: 10,
      base_shipping_discount_amount: 2,
      base_shipping_discount_tax_compensation_amnt: 0.15,
      base_shipping_tax_amount: 0.65,
      items: [],
    };
    expect(shippingOf(order)).toBe(8.8);
  });
});

describe("Given an order event from before the shipping fields were subscribed", () => {
  test("Then it is what the order charged beyond its lines: the grand total less each line's quantity × price, tax and discount", () => {
    const order = {
      base_grand_total: 26.21,
      items: [
        {
          base_price: 20,
          base_tax_amount: 1.21,
          item_id: 1,
          qty_ordered: 1,
          sku: "SIGN",
        },
      ],
    };
    expect(shippingOf(order)).toBe(5);
  });

  test("Then a discounted line and a child line are read the way the ERP's lines are", () => {
    const order = {
      base_grand_total: 61.5,
      items: [
        {
          base_discount_amount: 10,
          base_price: 20,
          base_tax_amount: 4,
          item_id: 1,
          qty_ordered: 3,
          sku: "A1",
        },
        { item_id: 2, parent_item_id: 1, sku: "A1" },
        { base_price: 5, item_id: 3, qty_ordered: 1, sku: "B2" },
      ],
    };
    // 60 + 4 - 10 + 5 = 59 of lines; 2.50 shipping.
    expect(shippingOf(order)).toBe(2.5);
  });

  test("Then an order with no shipping, or a grand total short of its lines, has none", () => {
    const lines = [{ base_price: 10, item_id: 1, qty_ordered: 1, sku: "A" }];
    expect(shippingOf({ base_grand_total: 10, items: lines })).toBe(0);
    expect(shippingOf({ base_grand_total: 9, items: lines })).toBe(0);
    expect(shippingOf({ items: lines })).toBe(0);
  });
});

describe("Given an order split between ERPs", () => {
  test("Then shipping is split by the value of each part after discounts, not by item count", () => {
    const shares = shippingShares(
      5,
      new Map([
        ["a", 500],
        ["b", 5],
      ]),
    );
    // 5.00 × 500/505 = 4.950…, 5.00 × 5/505 = 0.049…: 4.95 and 0.04, the cent left to the larger.
    expect(Object.fromEntries(shares)).toEqual({ a: 4.96, b: 0.04 });
  });

  test("Then the shares always add up to the shipping exactly, the cents that do not divide going to the larger part", () => {
    const shares = shippingShares(
      10,
      new Map([
        ["a", 1],
        ["b", 1],
        ["c", 1],
      ]),
    );
    expect(Object.fromEntries(shares)).toEqual({ a: 3.34, b: 3.33, c: 3.33 });
    const total = [...shares.values()].reduce((s, v) => s + v, 0);
    expect(Math.round(total * 100)).toBe(1000);
  });

  test("Then one ERP gets all of it, and parts worth nothing share it with the first", () => {
    expect(
      Object.fromEntries(shippingShares(7.5, new Map([["a", 40]]))),
    ).toEqual({ a: 7.5 });
    expect(
      Object.fromEntries(
        shippingShares(
          6,
          new Map([
            ["a", 0],
            ["b", 0],
          ]),
        ),
      ),
    ).toEqual({ a: 6, b: 0 });
  });

  test("Then no shipping is no share for anyone", () => {
    expect(
      Object.fromEntries(
        shippingShares(
          0,
          new Map([
            ["a", 10],
            ["b", 20],
          ]),
        ),
      ),
    ).toEqual({ a: 0, b: 0 });
  });
});

/*
 * Prices including tax, a discount taken off them: Commerce adds back a tax compensation on the
 * line (items[].base_discount_tax_compensation_amount, as GET orders/{id} answers it), which the
 * grand total holds. A part's total, lines plus its shipping share, must hold it too, or the
 * parts of a split order add up to less than the buyer paid.
 */
describe("Given an order line discounted on a price that includes tax", () => {
  test("Then the line's tax compensation is part of what the lines come to", () => {
    const lines = [
      {
        base_discount_amount: 10,
        base_discount_tax_compensation_amount: 0.83,
        base_price: 50,
        base_tax_amount: 7.17,
        item_id: 1,
        qty_ordered: 2,
        sku: "A1",
      },
    ];
    // 100 − 10 + 7.17 + 0.83
    expect(linesTotal(lines)).toBe(98);
  });
});
