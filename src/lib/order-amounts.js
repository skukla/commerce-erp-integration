const cents = (value) => Math.round(value * 100) / 100;

const itemsOf = (order) => {
  const items = order?.items ?? [];
  return Array.isArray(items) ? items : Object.values(items);
};

const parentsOf = (items) =>
  items.filter((item) => !item.parent_item_id && item.sku);

export function discountOf(item) {
  return Math.max(
    0,
    Number(item.base_discount_amount ?? item.discount_amount ?? 0) || 0,
  );
}

function lineValue(item) {
  return (
    Number(item.qty_ordered ?? item.qty ?? 1) *
      Number(item.base_price ?? item.price ?? 0) -
    discountOf(item)
  );
}

function lineTax(item) {
  return (
    Number(item.base_tax_amount ?? 0) +
    Number(item.base_discount_tax_compensation_amount ?? 0)
  );
}

export function linesTotal(lines) {
  const sum = parentsOf(lines).reduce(
    (total, item) => total + lineValue(item) + lineTax(item),
    0,
  );
  return cents(sum);
}

export function linesValue(lines) {
  return cents(
    parentsOf(lines).reduce((total, item) => total + lineValue(item), 0),
  );
}

const isGiven = (value) => value !== undefined && value !== null;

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

export function shippingShares(shipping, values) {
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
