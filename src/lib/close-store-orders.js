import { paramsForErp } from "#adapters/contract";
import { closeOrders, prepareCloseOf } from "#lib/close-orders";
import { viewsInScope } from "#lib/store-scope";

const NOT_FOUND = 404;

export async function resolveScope(params, scope, deps) {
  return viewsInScope(await deps.storeScope.readStoreStructure(params), scope);
}

async function holdersOf(orders, deps) {
  const byErp = new Map();
  const add = (erpId, reference) =>
    byErp.set(erpId, [...(byErp.get(erpId) ?? []), reference]);
  for (const order of orders) {
    const reference = String(order.increment_id);
    // biome-ignore lint/performance/noAwaitInLoops: one small record per order, in order
    const { parts } = await deps.orderParts.readOrderParts(reference);
    const held = Object.keys(parts ?? {});
    if (held.length > 0) {
      for (const erpId of held) {
        add(erpId, reference);
      }
    } else if (order.ext_order_id) {
      for (const entry of deps.erps) {
        add(entry.id, reference);
      }
    }
  }
  return byErp;
}

async function removeIn(params, entry, references, deps) {
  try {
    const res = await deps.erp.removeOrders(
      paramsForErp(params, entry),
      references,
    );
    if (res.ok) {
      return {
        notFound: res.data?.references?.notFound ?? [],
        removed: res.data?.removed ?? {},
      };
    }
    return res.status === NOT_FOUND
      ? "unsupported"
      : { failed: `the ERP answered ${res.status}` };
  } catch (error) {
    return { failed: error.message };
  }
}

async function removeFromErps(params, byErp, deps) {
  const answers = {};
  for (const [erpId, references] of byErp) {
    const entry = deps.erps.find((e) => e.id === erpId);
    answers[erpId] = entry
      ? // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, few ERPs
        await removeIn(params, entry, references, deps)
      : { failed: `no ERP ${erpId} in the list` };
  }
  return answers;
}

export async function closeStoreOrders(params, scope, viewIds, deps) {
  const ids = await deps.storeScope.orderIdsInViews(params, viewIds);
  const prepared = await prepareCloseOf(params, ids, deps);
  const byErp = await holdersOf(prepared.orders, deps);
  const done = {
    cleared: new Set(),
    holds: { failed: [], released: 0 },
    orders: { cleared: 0, failed: [] },
    touched: [],
  };
  const closed = await closeOrders(params, prepared, deps, done);
  const erpRemoved = await removeFromErps(params, byErp, deps);
  return {
    closed,
    erpRemoved,
    holds: done.holds,
    orders: done.orders,
    scope: { ...scope, storeViewIds: viewIds },
    touched: done.touched,
  };
}
