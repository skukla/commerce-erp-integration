/*
 * What a Commerce order's lines and shipping come to, read the way the ERP is sent them. One
 * place, because the order send (lib/order-sync.js) and the router's split
 * (src/router/route-order.js) must agree to the cent.
 *
 * An order line is worth quantity × price, plus its tax, less its discount. The order EVENT's
 * items carry no row total (live 2026-10-02: a total read from base_row_total came out 0), so
 * quantity and price are read instead, as the ERP's lines are.
 *
 * Shipping (AB-81, owner 2026-10-22) is what the order charged beyond its lines: its grand total
 * less the lines, which is the shipping, its tax, less any shipping discount. Read this way it
 * needs no field the order event does not already carry. Split between ERPs, it goes with the
 * lines, in proportion to each part's value after discounts (value, not item count: a 500.00
 * item and a 5.00 item must not share freight evenly), and the cents that do not divide go to
 * the larger part, so the shares always add up to the order's shipping exactly.
 */

/** Money, to the cent. */
const cents = (value) => Math.round(value * 100) / 100;

/** An order's lines, whether they come as a list or keyed by id. */
const itemsOf = (order) => {
  const items = order?.items ?? [];
  return Array.isArray(items) ? items : Object.values(items);
};

/** The lines the ERP is sent: parents with a SKU (a configurable's child travels with it). */
const parentsOf = (items) =>
  items.filter((item) => !item.parent_item_id && item.sku);

/**
 * What Commerce took off one order line: the row's discount from cart price rules (AB-16l).
 * The event carries `base_discount_amount` (the order subscription asks for it,
 * app.commerce.config.ts); an order read over REST carries both. Never below 0.
 */
export function discountOf(item) {
  return Math.max(
    0,
    Number(item.base_discount_amount ?? item.discount_amount ?? 0) || 0,
  );
}

/** One line's value after its discount, before tax: quantity × price − discount. */
function lineValue(item) {
  return (
    Number(item.qty_ordered ?? item.qty ?? 1) *
      Number(item.base_price ?? item.price ?? 0) -
    discountOf(item)
  );
}

/**
 * What some lines come to: each line's quantity × price, plus its tax, less its discount.
 * @param {object[]} lines order lines (child lines are left out)
 * @returns {number}
 */
export function linesTotal(lines) {
  const sum = parentsOf(lines).reduce(
    (total, item) =>
      total + lineValue(item) + Number(item.base_tax_amount ?? 0),
    0,
  );
  return cents(sum);
}

/**
 * Some lines' value after discounts, before tax: what a part's share of the shipping is in
 * proportion to.
 * @param {object[]} lines order lines (child lines are left out)
 * @returns {number}
 */
export function linesValue(lines) {
  return cents(
    parentsOf(lines).reduce((total, item) => total + lineValue(item), 0),
  );
}

/**
 * What the order charged for shipping: its grand total less its lines. Never below 0, and 0
 * for an order that names no grand total.
 * @param {object} order the Commerce order (its event's value, or as read over REST)
 * @returns {number}
 */
export function shippingOf(order) {
  if (
    order?.base_grand_total === undefined ||
    order.base_grand_total === null
  ) {
    return 0;
  }
  return Math.max(
    0,
    cents(Number(order.base_grand_total) - linesTotal(itemsOf(order))),
  );
}

/**
 * Split the shipping between an order's parts by value, to the cent.
 * @param {number} shipping the order's shipping
 * @param {Map<string, number>} values each part's value after discounts (linesValue), by ERP id
 * @returns {Map<string, number>} each part's share, by ERP id; they add up to `shipping`
 */
export function shippingShares(shipping, values) {
  // Whole cents throughout, so no float dust (0.29 × 100 = 28.999…) moves a cent between parts.
  const inCents = new Map(
    [...values].map(([id, v]) => [id, Math.max(0, Math.round(v * 100))]),
  );
  const total = [...inCents.values()].reduce((sum, v) => sum + v, 0);
  const whole = Math.round(Number(shipping) * 100) || 0;
  const shares = new Map();
  let given = 0;
  let largest = null;
  for (const [id, value] of inCents) {
    const part = total > 0 ? Math.floor((whole * value) / total) : 0;
    shares.set(id, part);
    given += part;
    if (largest === null || value > inCents.get(largest)) {
      largest = id;
    }
  }
  if (largest !== null) {
    shares.set(largest, shares.get(largest) + whole - given);
  }
  return new Map([...shares].map(([id, part]) => [id, part / 100]));
}
