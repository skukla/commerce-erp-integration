import { paymentReferenceOf } from "#lib/payment-reference";
import { listOrderInvoices } from "#src/order/commerce-order-api-client";

const asList = (items) =>
  Array.isArray(items) ? items : Object.values(items ?? {});

export function openToInvoice(order) {
  return new Map(
    asList(order?.items).map((line) => [
      Number(line.item_id),
      Math.max(
        0,
        Number(line.qty_ordered) -
          Number(line.qty_invoiced ?? 0) -
          Number(line.qty_canceled ?? 0),
      ),
    ]),
  );
}

async function coveringInvoices(params, orderId, itemIds, deps) {
  const invoices = await (deps.listOrderInvoices ?? listOrderInvoices)(
    params,
    orderId,
  );
  return asList(invoices)
    .filter((invoice) =>
      asList(invoice.items).some(
        (item) =>
          itemIds.has(Number(item.order_item_id)) && Number(item.qty) > 0,
      ),
    )
    .map((invoice) => String(invoice.increment_id ?? invoice.entity_id));
}

export async function alreadyInvoicedWords(
  params,
  order,
  before,
  all,
  deps = {},
) {
  const numbers = await coveringInvoices(
    params,
    Number(order.entity_id),
    new Set(before.map((line) => Number(line.order_item_id))),
    deps,
  );
  const where =
    paymentReferenceOf(order.payment) === null
      ? "in Commerce"
      : "in the web shop at checkout";
  const which =
    numbers.length > 0 ? ` (Commerce invoice ${numbers.join(" and ")})` : "";
  if (all) {
    return `already invoiced ${where}${which}, so no second invoice was made`;
  }
  const skus = before.map((line) => line.sku ?? `item ${line.order_item_id}`);
  return `${skus.join(", ")} already invoiced ${where}${which}, so only the rest was invoiced`;
}
