import { paramsForErp } from "#adapters/contract";
import { closeOrders, prepareClose } from "#lib/close-orders";
import { revertErp } from "#lib/detach-erp";
import { currentValues } from "#lib/ledger-current";

function ledgerWriters(params, { balance, commerce, tierPrices }) {
  return {
    creditLimit: (companyId, creditId, before) =>
      commerce.setCompanyCreditLimit(params, creditId, companyId, before),
    customAttributes: (companyId, before) =>
      commerce.setCompanyCustomAttributes(params, companyId, before),
    name: (sku, before) => commerce.setProductName(params, sku, before),
    payment: (entry) =>
      balance.decreaseCompanyBalance(params, entry.creditId, {
        comment: `Demo reset: payment ${entry.paymentNumber} taken back`,
        currency: entry.currency,
        orderIncrement: entry.incrementId,
        purchaseOrder: entry.paymentNumber,
        value: entry.after,
      }),
    price: (sku, before) => commerce.setProductPrice(params, sku, before),
    status: (companyId, before) =>
      commerce.setCompanyStatus(params, companyId, before),
    stock: (sku, source, before) =>
      commerce.setStock(params, sku, before, source),
    tierPrice: (entry) => tierPrices.revertTierPrice(params, entry),
  };
}

function currentReader(params, { current }) {
  return current
    ? (entries) => currentValues(params, entries, current)
    : undefined;
}

export async function detach(params, deps) {
  const { commerce, ledger } = deps;
  const erpId = params.erp ? String(params.erp) : undefined;
  const closing = params.closeOrders === true && erpId === undefined;
  const writers = ledgerWriters(params, deps);
  const options = { readCurrent: currentReader(params, deps) };
  const reverted = erpId
    ? await revertErp(params, erpId, writers, deps, options)
    : await ledger.revertLedger(writers, undefined, options);
  const orders = { cleared: 0, failed: [] };
  const holds = { failed: [], released: 0 };
  const cleared = new Set();
  const listed = await listedOrders(params, deps, erpId, orders);
  const prepared = closing
    ? await prepareClose(
        params,
        listed.map((order) => order.commerceOrderId).filter(Boolean),
        closeDeps(deps),
      )
    : undefined;
  await undoOrders(params, listed, commerce, { cleared, holds, orders });
  const closed = prepared
    ? await closeOrders(params, prepared, closeDeps(deps), {
        cleared,
        holds,
        orders,
      })
    : undefined;
  const activity = closed
    ? await clearActivity(closed, closeDeps(deps))
    : undefined;
  return {
    ...(erpId ? { erp: erpId } : {}),
    ...(closed ? { closed } : {}),
    ...(activity ? { activity } : {}),
    holds,
    orders,
    reverted,
  };
}

async function clearActivity(closed, deps) {
  const { activity } = deps;
  if (!activity) {
    return;
  }
  const historyCleared = await activity.clearHistory();
  const scheduledCleared = await activity.clearScheduledRuns();
  await activity.recordReset(resetLine(deps.today(), closed));
  return { historyCleared, scheduledCleared };
}

const ordersCount = (count) => `${count} ${count === 1 ? "order" : "orders"}`;
const returnsCount = (count) =>
  `${count} ${count === 1 ? "return" : "returns"}`;

export function resetLine(day, closed) {
  const done = [
    [closed.cancelled, "canceled"],
    [closed.refunded ?? 0, "refunded"],
    [closed.commented, "left open with a note"],
  ]
    .filter(([count]) => count > 0)
    .map(([count, words], index) =>
      index === 0 ? `${ordersCount(count)} ${words}` : `${count} ${words}`,
    );
  const returns = closed.returnsClosed ?? 0;
  if (returns > 0) {
    done.push(`${returnsCount(returns)} closed`);
  }
  const what = done.length > 0 ? done.join(", ") : "no orders to close";
  return `Demo reset on ${day}: ${what}; the ERPs' changes in Commerce undone. The activity before it was cleared.`;
}

function closeDeps(deps) {
  return {
    ...deps,
    today: deps.today ?? (() => new Date().toISOString().slice(0, 10)),
  };
}

async function listedOrders(params, deps, erpId, orders) {
  const items = [];
  for (const target of erpTargets(params, deps.erps, erpId)) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, few ERPs
    const listed = await deps.erp.listOrders(target.params);
    if (listed.ok) {
      items.push(...(listed.data.items ?? []));
    } else {
      orders.failed.push({
        error: `${target.label} orders answered ${listed.status}`,
        orderId: "*",
      });
    }
  }
  return withCommerceIds(params, items, deps.commerce, orders);
}

async function withCommerceIds(params, items, commerce, orders) {
  const numbers = [
    ...new Set(items.map((order) => order.purchaseOrderByCustomer)),
  ].filter(Boolean);
  const ids = new Map(
    await Promise.all(
      numbers.map(async (number) => {
        try {
          const hit = await commerce.findOrderByIncrementId(params, number);
          return [number, hit ? String(hit.entityId) : null];
        } catch (error) {
          orders.failed.push({ error: error.message, orderId: number });
          return [number, null];
        }
      }),
    ),
  );
  return items
    .filter((order) => ids.get(order.purchaseOrderByCustomer))
    .map((order) => ({
      ...order,
      commerceOrderId: ids.get(order.purchaseOrderByCustomer),
    }));
}

function erpTargets(params, erps, erpId) {
  if (!erps || erps.length <= 1) {
    return [{ label: "ERP", params }];
  }
  return erps
    .filter((entry) => erpId === undefined || entry.id === erpId)
    .map((entry) => ({
      label: entry.name,
      params: paramsForErp(params, entry),
    }));
}

async function undoOrders(params, items, commerce, { cleared, holds, orders }) {
  for (const order of items) {
    if (!order.commerceOrderId) {
      continue;
    }
    if (!cleared.has(order.commerceOrderId)) {
      cleared.add(order.commerceOrderId);
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one order at a time, in order
        await commerce.clearExtOrderId(params, order.commerceOrderId);
        orders.cleared += 1;
      } catch (error) {
        orders.failed.push({
          error: error.message,
          orderId: order.commerceOrderId,
        });
      }
    }
    if (order.creditStatus !== "held") {
      continue;
    }
    try {
      if (await commerce.unholdIfHeld(params, order.commerceOrderId)) {
        holds.released += 1;
      }
    } catch (error) {
      holds.failed.push({
        error: error.message,
        orderId: order.commerceOrderId,
      });
    }
  }
}
