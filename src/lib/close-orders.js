import {
  leadingNoteOf,
  openReturns,
  refundedOpenNote,
  refundOf,
  removedNote,
  resetPlanOf,
} from "#lib/reset-rule";

async function readOrders(params, ids, commerce) {
  const failed = [];
  const read = await Promise.all(
    [...ids].map(async (id) => {
      try {
        return await commerce.orders.get(params, id);
      } catch (error) {
        failed.push({
          error: `order ${id}: not read from Commerce: ${error.message}`,
          orderId: id,
        });
        return null;
      }
    }),
  );
  return { failed, orders: read.filter(Boolean) };
}

async function readTargets(params, listedIds, { commerce, orderParts }) {
  const ids = new Set(listedIds.map(String));
  const numbers = await orderParts.listOrderPartsIds();
  const hits = await Promise.all(
    numbers.map((incrementId) =>
      commerce.findOrderByIncrementId(params, incrementId),
    ),
  );
  let stale = 0;
  for (const [index, found] of hits.entries()) {
    if (found) {
      ids.add(String(found.entityId));
      // biome-ignore lint/performance/noAwaitInLoops: a rare drop of a stale record
    } else if (await orderParts.deleteOrderParts(numbers[index])) {
      stale += 1;
    }
  }
  return { ...(await readOrders(params, ids, commerce)), stale };
}

async function markAll(orders, deps, day) {
  for (const order of orders) {
    // biome-ignore lint/performance/noAwaitInLoops: one mark at a time, few orders
    await deps.orderParts.markClosedByReset(order.increment_id, day);
  }
}

export async function prepareClose(params, listedIds, deps) {
  const day = deps.today();
  const targets = await readTargets(params, listedIds, deps);
  await markAll(targets.orders, deps, day);
  return { day, ...targets };
}

export async function prepareCloseOf(params, orderIds, deps) {
  const day = deps.today();
  const targets = await readOrders(params, orderIds.map(String), deps.commerce);
  await markAll(targets.orders, deps, day);
  return { day, ...targets, stale: 0 };
}

async function forget(params, order, deps, tally, step) {
  if (await deps.orderParts.deleteOrderParts(order.increment_id)) {
    tally.closed.partsRemoved += 1;
  }
  if (order.ext_order_id && !tally.cleared.has(String(order.entity_id))) {
    step.name = "the ERP number clear";
    await deps.commerce.clearExtOrderId(params, order.entity_id);
    tally.orders.cleared += 1;
  }
}

async function closeReturn(params, rma, client) {
  const {
    comments: _c,
    tracks: _t,
    ...whole
  } = await client.getReturn(params, rma.entity_id);
  await client.updateReturn(params, rma.entity_id, {
    ...whole,
    items: [],
    status: "closed",
  });
  const saved = await client.getReturn(params, rma.entity_id);
  if (saved?.status !== "closed") {
    throw new Error(`Commerce kept it ${saved?.status ?? "open"}`);
  }
}

async function closeReturnsOf(params, order, deps, tally, step) {
  const client = deps.orderClient;
  const open = openReturns(
    await client.listOrderReturns(params, order.entity_id),
  );
  for (const rma of open) {
    step.name = `return ${rma.increment_id ?? rma.entity_id}: the close`;
    // biome-ignore lint/performance/noAwaitInLoops: one return at a time, few returns
    await closeReturn(params, rma, client);
    tally.closed.returnsClosed += 1;
  }
}

async function refundAll(params, id, deps, step) {
  step.name = "the read before the refund";
  const now = await deps.commerce.orders.get(params, id);
  step.name = "the refund";
  const body = now ? refundOf(now) : null;
  if (!body) {
    throw new Error("Commerce has nothing invoiced left to refund on it");
  }
  await deps.orderClient.refundOrder(params, id, body);
  step.name = "the read after the refund";
  const after = await deps.commerce.orders.get(params, id);
  return after?.state === "closed";
}

async function settle(params, order, plan, deps, tally, step) {
  const id = order.entity_id;
  const note = (text) => {
    step.name = "the correcting note";
    return deps.commerce.orders.comment(params, id, text);
  };
  if (plan.unhold) {
    step.name = "the release of its hold";
    if (await deps.commerce.unholdIfHeld(params, id)) {
      tally.holds.released += 1;
    }
  }
  if (plan.action === "cancel") {
    step.name = "the cancel";
    if ((await deps.commerce.orders.cancel(params, id)) === true) {
      return "cancelled";
    }
    await note(removedNote(tally.day));
    return "commented";
  }
  if (plan.invoice) {
    step.name = "the invoice";
    await deps.orderClient.invoiceRemainder(params, id);
  }
  if (await refundAll(params, id, deps, step)) {
    return "refunded";
  }
  await note(refundedOpenNote(tally.day));
  return "refundedOpen";
}

function touch(tally, order, outcome) {
  tally.touched?.push({ orderId: String(order.increment_id), outcome });
}

function count(tally, order, outcome) {
  tally.closed[outcome === "refundedOpen" ? "refunded" : outcome] += 1;
  touch(tally, order, outcome);
}

async function closeOne(params, order, deps, tally) {
  const plan = resetPlanOf(order);
  const step = { name: "the parts record delete" };
  try {
    if (plan === "done") {
      await forget(params, order, deps, tally, step);
      count(tally, order, "alreadyClosed");
      return;
    }
    if (!plan.noted || plan.action === "note") {
      step.name = "the note";
      await deps.commerce.orders.comment(
        params,
        order.entity_id,
        leadingNoteOf(plan.action, tally.day),
      );
    }
    step.name = "the parts record delete";
    await forget(params, order, deps, tally, step);
    step.name = "the read of its returns";
    await closeReturnsOf(params, order, deps, tally, step);
    const outcome =
      plan.action === "note"
        ? "commented"
        : await settle(params, order, plan, deps, tally, step);
    count(tally, order, outcome);
  } catch (error) {
    touch(tally, order, "failed");
    tally.closed.failed.push({
      error: `order ${order.increment_id}: ${step.name} failed: ${error.message}`,
      orderId: String(order.increment_id),
    });
  }
}

export async function closeOrders(params, prepared, deps, done) {
  const closed = {
    alreadyClosed: 0,
    cancelled: 0,
    commented: 0,
    failed: [...prepared.failed],
    partsRemoved: prepared.stale,
    refunded: 0,
    returnsClosed: 0,
  };
  const tally = { ...done, closed, day: prepared.day };
  for (const order of prepared.orders) {
    // biome-ignore lint/performance/noAwaitInLoops: one order at a time, in order
    await closeOne(params, order, deps, tally);
  }
  return closed;
}
