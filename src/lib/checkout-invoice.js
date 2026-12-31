import { paymentReferenceOf } from "#lib/payment-reference";

const CHECKOUT_SECONDS = 60;
const MS_PER_SECOND = 1000;
const OK = 200;

function timeOf(value) {
  return typeof value === "string"
    ? Date.parse(`${value.trim().replace(" ", "T")}Z`)
    : Number.NaN;
}

function madeWithOrder(orderCreatedAt, invoiceCreatedAt) {
  const apart = Math.abs(timeOf(invoiceCreatedAt) - timeOf(orderCreatedAt));
  return apart <= CHECKOUT_SECONDS * MS_PER_SECOND;
}

const hasId = (id) => id !== undefined && id !== null;

export async function checkoutInvoiceOf(params, invoice, deps) {
  const orderId = Number(invoice?.order_id);
  if (!(Number.isFinite(orderId) && hasId(invoice?.entity_id))) {
    return null;
  }
  const order = await deps.getOrder(params, orderId);
  if (!order || paymentReferenceOf(order.payment) === null) {
    return null;
  }
  const read = await deps.getInvoice(params, Number(invoice.entity_id));
  if (!madeWithOrder(order.created_at, read?.created_at)) {
    return null;
  }
  return {
    message: `Commerce invoice ${invoice.increment_id ?? invoice.entity_id} was made at checkout, when the card payment was captured: no ERP is told of it, as each ERP records that payment from the order's payment reference.`,
    orderRef: String(order.increment_id),
    outcome: "done",
    statusCode: OK,
  };
}
