import { CARD_KEPT, paymentReferenceOf } from "#lib/payment-reference";
import {
  addComment,
  getOrder,
  holdOrder,
  unholdOrder,
} from "#src/order/commerce-order-api-client";

const HOLDED = "holded";

export const PARTIALLY_HELD = "partially_held";

const STATE_DEFAULT = Object.freeze({
  new: "pending",
  processing: "processing",
});

const FINISHED = Object.freeze(["canceled", "closed", "complete"]);

const WAITS = Object.freeze(["held", "failed", "cancelled"]);
const SENDING = "sending";

const commerceCalls = () => ({
  addComment: (...args) => addComment(...args),
  getOrder,
  holdOrder,
  unholdOrder,
});

function waitingPieces(record) {
  const pieces = Object.entries(record?.parts ?? {})
    .filter(([, part]) => WAITS.includes(part.status))
    .map(([id, part]) =>
      part.status === "cancelled"
        ? `${id} was canceled in its ERP; close it with a credit memo`
        : `waiting on ${id} (${part.status})`,
    );
  if ((record?.unrouted ?? []).length > 0) {
    pieces.push(`${record.unrouted.join(", ")} reached no ERP`);
  }
  if ((record?.conflicts ?? []).length > 0) {
    pieces.push(
      `${record.conflicts.map((c) => c.sku).join(", ")} is claimed by two ERPs`,
    );
  }
  return pieces;
}

const allCancelledReason = (paidByCard) =>
  paidByCard
    ? `every part was canceled in its ERP. ${CARD_KEPT}`
    : "every part was canceled in its ERP; cancel the order in Commerce";

export function combinedStatus(record, { paidByCard = false } = {}) {
  const statuses = Object.values(record?.parts ?? {}).map((p) => p.status);
  const waiting = waitingPieces(record);
  const moving = statuses.filter((s) => !WAITS.includes(s));
  if (waiting.length > 0 && moving.length === 0) {
    const allCancelled =
      statuses.length > 0 && statuses.every((s) => s === "cancelled");
    return {
      reason: allCancelled
        ? allCancelledReason(paidByCard)
        : waiting.join("; "),
      status: "on-hold",
    };
  }
  if (waiting.length > 0) {
    return { reason: waiting.join("; "), status: "partially-held" };
  }
  if (statuses.includes(SENDING)) {
    return { reason: "a part is still being sent", status: "pending" };
  }
  return { reason: "every part is with its ERP", status: "processing" };
}

function decidePartiallyHeld(state, current) {
  if (state === HOLDED) {
    return "release-partially-held";
  }
  return current === PARTIALLY_HELD ? "none" : "mark-partially-held";
}

export function decideOrderAction(status, state, current) {
  if (FINISHED.includes(state)) {
    return "none";
  }
  if (status === "on-hold") {
    return state === HOLDED ? "none" : "hold";
  }
  if (status === "partially-held") {
    return decidePartiallyHeld(state, current);
  }
  if (state === HOLDED) {
    return "release";
  }
  return current === PARTIALLY_HELD ? "clear-partially-held" : "none";
}

async function writeStatus(params, orderId, status, note, commerce, logger) {
  const history = {
    comment: note,
    is_customer_notified: 0,
    is_visible_on_front: 0,
  };
  try {
    await commerce.addComment(params, orderId, {
      statusHistory: { ...history, status },
    });
  } catch (error) {
    if (error.response?.status !== 400) {
      throw error;
    }
    logger?.warn?.(
      `order ${orderId}: status "${status}" refused (${error.message}); assign it to the order's state in Stores > Order Status. Writing the note alone.`,
    );
    await commerce.addComment(params, orderId, { statusHistory: history });
  }
}

async function markPartiallyHeld(
  params,
  orderId,
  combined,
  release,
  commerce,
  logger,
) {
  if (release) {
    await commerce.unholdOrder(params, orderId);
  }
  await writeStatus(
    params,
    orderId,
    PARTIALLY_HELD,
    `Partially Held: ${combined.reason}. The other parts go ahead.`,
    commerce,
    logger,
  );
}

async function clearPartiallyHeld(params, orderId, state, commerce, logger) {
  const note = "No part is waiting any more.";
  const status = STATE_DEFAULT[state];
  if (status) {
    await writeStatus(params, orderId, status, note, commerce, logger);
    return;
  }
  await commerce.addComment(params, orderId, {
    statusHistory: {
      comment: note,
      is_customer_notified: 0,
      is_visible_on_front: 0,
    },
  });
}

export async function applyCombinedStatus(
  params,
  orderId,
  record,
  commerce = commerceCalls(),
  logger = console,
) {
  const order = await commerce.getOrder(params, orderId);
  const combined = combinedStatus(record, {
    paidByCard: paymentReferenceOf(order?.payment) !== null,
  });
  const action = decideOrderAction(
    combined.status,
    order?.state,
    order?.status,
  );
  if (action === "hold") {
    await commerce.holdOrder(params, orderId);
  }
  if (action === "release") {
    await commerce.unholdOrder(params, orderId);
  }
  if (action === "mark-partially-held" || action === "release-partially-held") {
    await markPartiallyHeld(
      params,
      orderId,
      combined,
      action === "release-partially-held",
      commerce,
      logger,
    );
  }
  if (action === "clear-partially-held") {
    await clearPartiallyHeld(params, orderId, order?.state, commerce, logger);
  }
  return { ...combined, action };
}

export async function setWholeOrderHold(
  params,
  orderId,
  held,
  commerce = commerceCalls(),
) {
  const order = await commerce.getOrder(params, orderId);
  const isHeld = order?.state === HOLDED;
  if (held && !isHeld) {
    await commerce.holdOrder(params, orderId);
  }
  if (!held && isHeld) {
    await commerce.unholdOrder(params, orderId);
  }
}
