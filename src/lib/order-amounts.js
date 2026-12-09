/*
 * What a Commerce order's lines and shipping come to, read the way the ERP is sent them. One
 * place, because the order send (lib/order-sync.js) and the router's split
 * (src/router/route-order.js) must agree to the cent.
 *
 * An order line is worth quantity × price, plus its tax, less its discount. The order EVENT's
 * items carry no row total (live 2026-10-02: a total read from base_row_total came out 0), so
 * quantity and price are read instead, as the ERP's lines are.
 *
 * Shipping (AB-81, owner 2026-10-22) is what the buyer paid for it, read from Commerce's own
 * shipping fields, which the order event carries from app version 0.15.0 (shippingOf). Split
 * between ERPs, it goes with the lines, in proportion to each part's value after discounts
 * (value, not item count: a 500.00 item and a 5.00 item must not share freight evenly), and the
 * cents that do not divide go to the larger part, so the shares always add up to the order's
 * shipping exactly.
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
 * One line's tax: its tax amount, plus the tax compensation Commerce adds back when a discount
 * comes off a price that includes tax (base_discount_tax_compensation_amount, as the order
 * answers it over REST and as the order event carries it from app version 0.15.0). The grand
 * total holds both, so a part's total must too.
 */
function lineTax(item) {
  return (
    Number(item.base_tax_amount ?? 0) +
    Number(item.base_discount_tax_compensation_amount ?? 0)
  );
}

/**
 * What some lines come to: each line's quantity × price, plus its tax, less its discount.
 * @param {object[]} lines order lines (child lines are left out)
 * @returns {number}
 */
export function linesTotal(lines) {
  const sum = parentsOf(lines).reduce(
    (total, item) => total + lineValue(item) + lineTax(item),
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

const isGiven = (value) => value !== undefined && value !== null;

/**
 * What the buyer paid for shipping, from Commerce's own shipping figures: the shipping amount,
 * less the discount on it (Commerce stores it as a positive amount), plus its tax, plus the tax
 * compensation Commerce adds when a discount is taken off a price that includes tax (the order's
 * base_shipping_* fields, named as GET orders/{id} answers them, "amnt" being Commerce's own
 * spelling, and carried by the order event from app version 0.15.0). Never below 0.
 *
 * An order that carries no shipping amount takes the reading this replaced: what the grand total
 * holds beyond the lines. That is for order events raised under the subscription from before
 * 0.15.0, which can still arrive after this code is deployed: Adobe I/O Events redelivers an event
 * that failed for up to a day, and a store keeps the old subscription until a deploy upgrades it
 * (docs/eventing.md). The old reading counts a surcharge such as gift wrap as shipping, and comes
 * out short when store credit or a gift card paid part of the order, which is why it is not used
 * when the fields are there.
 * @param {object} order the Commerce order (its event's value, or as read over REST)
 * @returns {number}
 */
export function shippingOf(order) {
  if (isGiven(order?.base_shipping_amount)) {
    return Math.max(
      0,
      cents(
        Number(order.base_shipping_amount) -
          Number(order.base_shipping_discount_amount ?? 0) +
          Number(order.base_shipping_tax_amount ?? 0) +
          Number(order.base_shipping_discount_tax_compensation_amnt ?? 0),
      ),
    );
  }
  if (!isGiven(order?.base_grand_total)) {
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
