import { readRecord, updateRecord } from "#lib/history";

const companyOf = (d) =>
  d.companyId === undefined
    ? { ref: d.partnerId, who: `customer ${d.partnerId}` }
    : { ref: d.companyId, who: `company ${d.companyId}` };

const quoted = (field, value) => (field === "name" ? `"${value}"` : `${value}`);

const DESCRIBE = {
  block: (d) => ({
    message: `${companyOf(d).who}: ${d.blocked ? "blocked" : "unblocked"}`,
    ref: companyOf(d).ref,
  }),
  cancel: (d) => ({
    message: `order ${d.incrementId}: canceled`,
    ref: d.incrementId,
  }),
  contract: (d) => ({
    message: `partner ${d.partnerId}: ${Array.isArray(d.lines) ? d.lines.length : 0} price line(s) in force`,
    ref: d.partnerId,
  }),
  credit: (d) => ({
    message: `${companyOf(d).who}: credit limit ${d.creditLimit}`,
    ref: companyOf(d).ref,
  }),
  "credit-memo": (d) => ({
    message: `order ${d.incrementId}: credited (credit memo ${d.creditMemoNumber})`,
    ref: d.incrementId,
  }),
  hold: (d) => ({
    message: `order ${d.incrementId}: ${d.held ? "on credit hold" : "credit hold released"}`,
    ref: d.incrementId,
  }),
  invoice: (d) => ({
    message: `order ${d.incrementId}: invoiced`,
    ref: d.incrementId,
  }),
  "order-status": (d) => ({
    message: `order ${d.incrementId}: ${d.status}`,
    ref: d.incrementId,
  }),
  payment: (d) => ({
    message: `order ${d.incrementId}: paid (payment ${d.paymentNumber}, ${d.amount})`,
    ref: d.incrementId,
  }),
  product: (d) => ({
    message: `SKU ${d.sku}: ${(d.changed ?? [])
      .map((f) => `${f} ${quoted(f, d.previous?.[f])} to ${quoted(f, d[f])}`)
      .join(", ")}`,
    ref: d.sku,
  }),
  return: (d) => ({
    message: `order ${d.incrementId}: return order ${d.returnNumber} received`,
    ref: d.incrementId,
  }),
  shipment: (d) => ({
    message: `order ${d.incrementId}: shipped`,
    ref: d.incrementId,
  }),
  stock: (d) => {
    const lines = Array.isArray(d) ? d : [d];
    const line = (l) =>
      `SKU ${l.sku} at ${l.source ?? "default"}: ${l.outOfStock ? "out of stock" : `${l.quantity} in stock`}`;
    return lines.length === 1
      ? { message: line(lines[0]), ref: lines[0].sku }
      : {
          message: `${lines.length} products: stock changed (${lines.map(line).join("; ")})`,
          ref: "",
        };
  },
};

const CLIENT_ERROR = 400;
const SERVER_ERROR = 500;

function outcomeOf(response) {
  const status =
    response?.error?.statusCode ?? response?.statusCode ?? SERVER_ERROR;
  if (status < CLIENT_ERROR) {
    return { outcome: "applied" };
  }
  const reason =
    response?.error?.body?.message ?? `the handler answered ${status}`;
  return { outcome: status < SERVER_ERROR ? "refused" : "failed", reason };
}

async function record(kind, params, ended) {
  const data = params.data ?? {};
  const { message, ref } = (
    DESCRIBE[kind] ?? (() => ({ message: kind, ref: "" }))
  )(data);
  const eventId =
    typeof params.id === "string" && params.id ? params.id : `${Date.now()}`;
  await updateRecord(`erp.${eventId}`, (before, now) => ({
    attempts: (before?.attempts ?? 0) + 1,
    direction: "from-erp",
    event: { data, type: params.type },
    eventId,
    firstAt: before?.firstAt ?? now,
    kind,
    lastAt: now,
    message: ended.reason
      ? `${message} — not applied: ${ended.reason}`
      : message,
    outcome: ended.outcome,
    ref: String(ref ?? ""),
    ...(params.__retriedBy ? { retriedBy: params.__retriedBy } : {}),
  }));
}

export function recordingErpEvent(kind, handler) {
  return async (params) => {
    let response;
    try {
      response = await handler(params);
    } catch (error) {
      await record(kind, params, { outcome: "failed", reason: error.message });
      throw error;
    }
    await record(kind, params, outcomeOf(response));
    return response;
  };
}

export const HANDLER_ACTIONS = {
  block: "company-backoffice/status-updated",
  cancel: "order-backoffice/cancelled",
  contract: "company-backoffice/contract-updated",
  credit: "company-backoffice/credit-updated",
  "credit-memo": "order-backoffice/creditmemo-created",
  invoice: "order-backoffice/invoice-created",
  "order-status": "order-backoffice/updated",
  payment: "order-backoffice/payment-received",
  product: "product-backoffice/updated",
  return: "order-backoffice/return-updated",
  shipment: "order-backoffice/shipment-created",
  stock: "stock-backoffice/updated",
};

export function readErpEvent(eventId) {
  return readRecord(`erp.${eventId}`);
}
