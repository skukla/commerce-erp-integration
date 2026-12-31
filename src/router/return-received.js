import { erpById, loadErps } from "#lib/erps";
import { lockOrder, unlockOrder } from "#lib/order-parts";
import { readOrderReturn, writeOrderReturn } from "#lib/order-returns";
import {
  asList,
  movesByLine,
  parentsOf,
  routedItemsOf,
  senderOf,
} from "#router/return-items";
import { moveReturnItems } from "#router/return-statuses";
import {
  addReturnComment,
  getOrder,
} from "#src/order/commerce-order-api-client";

const BACK = Object.freeze(["received", "credited"]);

function namedPiece(record, data) {
  if (data.erpId && record.pieces[data.erpId]) {
    return data.erpId;
  }
  const byNumber = Object.entries(record.pieces).filter(
    ([, piece]) =>
      data.returnNumber && piece.returnNumber === String(data.returnNumber),
  );
  return byNumber.length === 1 ? byNumber[0][0] : null;
}

async function receiverOf(erps, record, data) {
  const id = namedPiece(record, data);
  if (id) {
    return {
      id,
      matched: true,
      name: erpById(erps, id)?.name ?? record.pieces[id].erpName ?? id,
    };
  }
  const sender = await senderOf(erps, data);
  return sender.matched
    ? { id: sender.erp.id, matched: true, name: sender.erp.name }
    : sender;
}

async function receiveUnderLock(params, data, erp, deps) {
  const returnId = Number(data.commerceReturnId);
  const record = await readOrderReturn(returnId);
  const piece = record.pieces[erp.id];
  const fresh = !BACK.includes(piece?.status);
  const words = `Goods received by ${erp.name} (return order ${data.returnNumber})`;
  if (piece && fresh) {
    record.pieces[erp.id] = {
      ...piece,
      receivedAt: new Date().toISOString(),
      status: "received",
    };
    await writeOrderReturn(returnId, record);
  }
  if (fresh) {
    await (deps.addReturnComment ?? addReturnComment)(params, returnId, words);
  }
  const order = await (deps.getOrder ?? getOrder)(params, Number(data.orderId));
  const parents = parentsOf(order);
  const qtyByLine = new Map();
  for (const line of asList(data.items)) {
    const id = Number(line.orderItemId);
    const parent = parents.get(id) ?? id;
    qtyByLine.set(parent, (qtyByLine.get(parent) ?? 0) + Number(line.qty));
  }
  await moveReturnItems(params, returnId, {
    deps,
    moves: movesByLine(qtyByLine, parents),
    routed: routedItemsOf(record),
    stage: "received",
  });
  return { matched: true, message: fresh ? words : `${words}: already noted` };
}

export async function returnReceivedFromErp(params, data, deps = {}) {
  const returnId = Number(data?.commerceReturnId);
  if (!(data?.commerceReturnId && Number.isFinite(returnId))) {
    return { matched: false, reason: "the event names no Commerce return" };
  }
  const erps = deps.erps ?? (await loadErps(params));
  const erp = await receiverOf(erps, await readOrderReturn(returnId), data);
  if (!erp.matched) {
    return erp;
  }
  const token = await lockOrder(data.incrementId, {
    attempts: deps.attempts,
    wait: deps.wait,
  });
  if (!token) {
    return {
      busy: true,
      reason: `order ${data.incrementId}: another write to the order is running; try again`,
    };
  }
  try {
    return await receiveUnderLock(params, data, erp, deps);
  } finally {
    await unlockOrder(data.incrementId, token);
  }
}
