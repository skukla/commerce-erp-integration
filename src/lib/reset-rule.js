export const RESET_NOTE = "by the demo reset on";

export const cancelledNote = (day) => `Canceled by the demo reset on ${day}.`;
export const refundedNote = (day) =>
  `Refunded and closed by the demo reset on ${day}.`;
export const refundedOpenNote = (day) =>
  `Refunded the invoiced items by the demo reset on ${day}.`;
export const LEFT_OPEN_NOTE =
  "The ERP documents for this order were removed by the demo reset on";
export const removedNote = (day) => `${LEFT_OPEN_NOTE} ${day}.`;

export function leadingNoteOf(action, day) {
  if (action === "cancel") {
    return cancelledNote(day);
  }
  return action === "refund" ? refundedNote(day) : removedNote(day);
}

const UNCANCELLABLE_STATES = new Set([
  "canceled",
  "closed",
  "complete",
  "payment_review",
]);

const FINISHED_STATES = new Set(["canceled", "closed"]);

const UNCREDITABLE_STATES = new Set(["payment_review"]);

const CLOSED_RETURNS = new Set(["closed", "processed_closed"]);

const qty = (value) => Number(value ?? 0);
const linesOf = (order) =>
  Array.isArray(order.items) ? order.items : Object.values(order.items ?? {});
const topLines = (order) =>
  linesOf(order).filter(
    (i) => i.parent_item_id === undefined || i.parent_item_id === null,
  );

export function cancellableByReset(order) {
  if (UNCANCELLABLE_STATES.has(order.state)) {
    return false;
  }
  const items = linesOf(order);
  if (items.some((i) => qty(i.qty_invoiced) > 0 || qty(i.qty_shipped) > 0)) {
    return false;
  }
  return items.some((i) => qty(i.qty_ordered) - qty(i.qty_canceled) > 0);
}

export function refundOf(order) {
  const items = topLines(order)
    .map((i) => ({
      order_item_id: Number(i.item_id),
      qty: qty(i.qty_invoiced) - qty(i.qty_refunded),
    }))
    .filter((i) => i.qty > 0 && Number.isFinite(i.order_item_id));
  if (items.length === 0) {
    return null;
  }
  const shipping = Math.max(
    0,
    qty(order.base_shipping_invoiced) - qty(order.base_shipping_refunded),
  );
  return {
    arguments: {
      adjustment_negative: 0,
      adjustment_positive: 0,
      shipping_amount: shipping,
    },
    items,
    notify: false,
  };
}

const historyHas = (order, words) =>
  (order.status_histories ?? []).some((h) =>
    String(h?.comment ?? "").includes(words),
  );

export const hasResetNote = (order) => historyHas(order, RESET_NOTE);

const RESET_DAY = new RegExp(`${RESET_NOTE} (\\d{4}-\\d{2}-\\d{2})`, "u");

export function resetNoteDayOf(order) {
  for (const h of order.status_histories ?? []) {
    const day = String(h?.comment ?? "").match(RESET_DAY)?.[1];
    if (day) {
      return day;
    }
  }
  return null;
}

const notAllInvoiced = (order) =>
  linesOf(order).some(
    (i) => qty(i.qty_ordered) - qty(i.qty_invoiced) - qty(i.qty_canceled) > 0,
  );

function actionOf(order) {
  if (cancellableByReset(order)) {
    return { action: "cancel", invoice: false };
  }
  if (UNCREDITABLE_STATES.has(order.state)) {
    return { action: "note", invoice: false };
  }
  const invoice = notAllInvoiced(order);
  return invoice || refundOf(order)
    ? { action: "refund", invoice }
    : { action: "note", invoice: false };
}

export function resetPlanOf(order) {
  if (FINISHED_STATES.has(order.state) || historyHas(order, LEFT_OPEN_NOTE)) {
    return "done";
  }
  return {
    ...actionOf(order),
    noted: hasResetNote(order),
    unhold: order.state === "holded",
  };
}

export const openReturns = (returns) =>
  (returns ?? []).filter((r) => !CLOSED_RETURNS.has(String(r?.status ?? "")));
