import { loadErps } from "#lib/erps";
import { shippingOf } from "#lib/order-amounts";
import { lockOrder, unlockOrder } from "#lib/order-parts";
import {
  readOrderCredits,
  readOrderReturn,
  writeOrderCredits,
  writeOrderReturn,
} from "#lib/order-returns";
import {
  asList,
  lineInPart,
  movesByLine,
  parentsOf,
  routedItemsOf,
  senderOf,
} from "#router/return-items";
import { moveReturnItems } from "#router/return-statuses";
import {
  addComment,
  addReturnComment,
  getOrder,
  refundOrderItems,
} from "#src/order/commerce-order-api-client";

function creditedLines(order, data, sender) {
  const parents = parentsOf(order);
  const byParent = new Map();
  const foreign = [];
  for (const line of asList(data.items)) {
    const id = Number(line.orderItemId);
    const parent = parents.get(id);
    if (parent === undefined) {
      return { reason: `the order has no line ${line.orderItemId}` };
    }
    if (sender.part && !lineInPart(sender.part, id, parent, line.sku)) {
      foreign.push(id);
      continue;
    }
    byParent.set(parent, (byParent.get(parent) ?? 0) + Number(line.qty));
  }
  if (foreign.length > 0) {
    const s = foreign.length > 1 ? "s" : "";
    return {
      reason: `line${s} ${foreign.join(", ")} ${s ? "are" : "is"} not ${sender.erp.name}'s`,
    };
  }
  const items = [...byParent]
    .filter(([, qty]) => qty > 0)
    .map(([order_item_id, qty]) => ({ order_item_id, qty }));
  return items.length > 0 ? { items } : { reason: "it credits no line" };
}

async function creditReturn(params, data, credit, deps) {
  const returnId = Number(data.commerceReturnId);
  const record = await readOrderReturn(returnId);
  const piece = record.pieces[credit.erp.id];
  if (piece) {
    const memos = new Set(piece.creditMemos ?? []);
    memos.add(String(data.creditMemoNumber));
    record.pieces[credit.erp.id] = {
      ...piece,
      creditMemos: [...memos],
      status: "credited",
    };
    await writeOrderReturn(returnId, record);
  }
  if (credit.fresh) {
    await (deps.addReturnComment ?? addReturnComment)(
      params,
      returnId,
      `Credited by ${credit.erp.name} (credit memo ${data.creditMemoNumber})`,
    );
  }
  await moveReturnItems(params, returnId, {
    deps,
    moves: movesByLine(
      new Map(credit.items.map((i) => [i.order_item_id, i.qty])),
      credit.parents,
    ),
    routed: routedItemsOf(record),
    stage: "approved",
  });
}

const toCents = (value) => Math.round(value * 100) / 100;

function shippingToRefund(order, data) {
  const credited = Math.max(0, Number(data.shipping) || 0);
  const base = order?.base_shipping_amount;
  if (credited === 0 || base === undefined || base === null) {
    return credited;
  }
  const paid = shippingOf(order);
  const scaled =
    paid > 0 ? toCents((Number(base) * Math.min(credited, paid)) / paid) : 0;
  const invoiced = Number(order.base_shipping_invoiced ?? base);
  const refunded = Number(order.base_shipping_refunded ?? 0);
  return Math.min(scaled, Math.max(0, toCents(invoiced - refunded)));
}

async function shippingUnderLock(params, orderId, data, deps) {
  if (!(Number(data.shipping) > 0)) {
    return 0;
  }
  const current = await (deps.getOrder ?? getOrder)(params, orderId);
  return shippingToRefund(current, data);
}

async function creditUnderLock(params, orderId, data, credit, deps) {
  const incrementId = String(data.incrementId);
  const credits = await readOrderCredits(incrementId);
  const key = `${credit.erp.id}/${data.creditMemoNumber}`;
  const fresh = !credits.applied[key];
  const words = `Credited in ${credit.erp.name} (credit memo ${data.creditMemoNumber})`;
  if (fresh) {
    const shipping = await shippingUnderLock(params, orderId, data, deps);
    const id = await (deps.refundOrderItems ?? refundOrderItems)(
      params,
      orderId,
      credit.items,
      words,
      shipping,
    );
    credits.applied[key] = {
      at: new Date().toISOString(),
      commerceCreditMemoId: String(id),
      items: credit.items,
      ...(shipping > 0 ? { shipping } : {}),
      ...(data.returnNumber ? { returnNumber: data.returnNumber } : {}),
    };
    await writeOrderCredits(incrementId, credits);
    await (deps.addComment ?? addComment)(params, orderId, {
      statusHistory: {
        comment: words,
        is_customer_notified: 0,
        is_visible_on_front: 0,
      },
    });
  }
  if (data.commerceReturnId) {
    await creditReturn(params, data, { ...credit, fresh }, deps);
  }
  return fresh
    ? { erpId: credit.erp.id, matched: true, message: words }
    : {
        already: true,
        erpId: credit.erp.id,
        matched: true,
        message: `${words}: already credited`,
      };
}

export async function creditMemoFromErp(params, orderId, data, deps = {}) {
  const label = `order ${data?.incrementId}`;
  if (!data?.creditMemoNumber) {
    return {
      matched: false,
      reason: `${label}: the credit memo has no number`,
    };
  }
  const erps = deps.erps ?? (await loadErps(params));
  const sender = await senderOf(erps, data);
  if (!sender.matched) {
    return sender;
  }
  const order = await (deps.getOrder ?? getOrder)(params, orderId);
  const lines = creditedLines(order, data, sender);
  if (lines.reason) {
    return {
      matched: false,
      reason: `${label}: ${lines.reason}; credit memo ${data.creditMemoNumber} not applied`,
    };
  }
  const token = await lockOrder(data.incrementId, {
    attempts: deps.attempts,
    wait: deps.wait,
  });
  if (!token) {
    return {
      busy: true,
      reason: `${label}: another write to the order is running; try again`,
    };
  }
  try {
    return await creditUnderLock(
      params,
      orderId,
      data,
      { erp: sender.erp, items: lines.items, parents: parentsOf(order) },
      deps,
    );
  } finally {
    await unlockOrder(data.incrementId, token);
  }
}
