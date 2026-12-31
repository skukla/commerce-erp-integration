import { getOrderByIncrementId } from "#lib/commerce";
import { closedByReset } from "#lib/order-parts";
import { resetNoteDayOf } from "#lib/reset-rule";

const OK = 200;

const skipped = (incrementId, day) => ({
  message: `order ${incrementId} was closed by the demo reset on ${day}; it is not sent to any ERP.`,
  outcome: "skipped",
  statusCode: OK,
});

async function noteDayOf(params, order, readOrder) {
  if (Array.isArray(order.status_histories)) {
    return resetNoteDayOf(order);
  }
  try {
    const read = await readOrder(params, order.increment_id);
    return read ? resetNoteDayOf(read) : null;
  } catch {
    return null;
  }
}

export async function resetClosedAnswer(
  params,
  order,
  readOrder = getOrderByIncrementId,
) {
  const incrementId = order?.increment_id;
  if (!incrementId) {
    return null;
  }
  const mark = await closedByReset(incrementId);
  if (mark) {
    return skipped(incrementId, mark.day);
  }
  const day = await noteDayOf(params, order, readOrder);
  return day ? skipped(incrementId, day) : null;
}

export async function resetClosedAnswerOfOrder(params, orderId, getOrder) {
  const id = Number(orderId);
  if (!(Number.isFinite(id) && id > 0)) {
    return null;
  }
  try {
    const order = await getOrder(params, id);
    const incrementId = order?.increment_id;
    if (!incrementId) {
      return null;
    }
    const mark = await closedByReset(incrementId);
    const day = mark?.day ?? resetNoteDayOf(order);
    return day ? skipped(incrementId, day) : null;
  } catch {
    return null;
  }
}
