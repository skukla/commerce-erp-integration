/*
 * Undo what this integration wrote onto Commerce: the company credit limits and blocks,
 * the product names, prices and stock the ERP decided, and the contract prices it wrote into
 * companies' shared catalogs as tier prices, and the company credit an ERP payment gave back
 * (all from the ledger), plus the ERP
 * order numbers on orders (from the ERP's own order list). Reset runs it before wiping
 * the ERP; removing the integration runs it before the uninstall.
 *
 * Commerce is the permanent system in a demo and the ERP is transient (owner,
 * 2026-09-23), so the rule is: everything the ERP wrote that Commerce CAN undo goes
 * back. What stays is what Commerce itself cannot delete — notes in order histories,
 * shipments, invoices and cancellations. Orders are the stated exception: Commerce has
 * no API to delete one, so the ERP's number is cleared instead — and an order the ERP
 * still holds for credit is taken off hold, since a hold is a state Commerce can undo.
 *
 * With one ERP named, only that ERP's writes are undone (lib/detach-erp.js), so one ERP can be
 * reset while the others keep theirs.
 */
import { paramsForErp } from "#adapters/contract";
import { closeOrders, prepareClose } from "#lib/close-orders";
import { revertErp } from "#lib/detach-erp";
import { currentValues } from "#lib/ledger-current";

/**
 * The ledger's writers: one per thing the ERP can change on Commerce (lib/ledger.js).
 * @param {object} params action params
 * @param {object} deps `{ balance, commerce, tierPrices }`
 */
function ledgerWriters(params, { balance, commerce, tierPrices }) {
  return {
    creditLimit: (companyId, creditId, before) =>
      commerce.setCompanyCreditLimit(params, creditId, companyId, before),
    customAttributes: (companyId, before) =>
      commerce.setCompanyCustomAttributes(params, companyId, before),
    name: (sku, before) => commerce.setProductName(params, sku, before),
    // A payment gave the company credit back (router/payments.js): take the same amount back.
    payment: (entry) =>
      balance.decreaseCompanyBalance(params, entry.creditId, {
        comment: `Demo reset: payment ${entry.paymentNumber} taken back`,
        currency: entry.currency,
        orderIncrement: entry.incrementId,
        purchaseOrder: entry.paymentNumber,
        value: entry.after,
      }),
    price: (sku, before) => commerce.setProductPrice(params, sku, before),
    // Nothing writes a company status any more (an ERP's block holds its orders instead,
    // owner 2026-09-28), but installs from before that change hold ledger entries for a
    // status they did write. Undoing that existing data is what detach is for, so this stays.
    status: (companyId, before) =>
      commerce.setCompanyStatus(params, companyId, before),
    stock: (sku, source, before) =>
      commerce.setStock(params, sku, before, source),
    tierPrice: (entry) => tierPrices.revertTierPrice(params, entry),
  };
}

/**
 * What Commerce holds now for the entries about to be put back, so the answer can name each
 * value edited in the Admin since the ERP wrote it (lib/ledger-current.js, AB-83). Absent when
 * the caller gave no readers: nothing is then compared.
 * @param {object} params action params
 * @param {object} deps `{ current?: { productsNow, quantitiesNow, getCompany, getCompanyCredit } }`
 */
function currentReader(params, { current }) {
  return current
    ? (entries) => currentValues(params, entries, current)
    : undefined;
}

/**
 * Undo what the integration wrote on Commerce: for every ERP, or with `params.erp` for that
 * one ERP only (AB-16c: its ledger entries, its share of each company's credit, and its own
 * orders), leaving the other ERPs' writes. The caller checks the id is listed (erp/detach).
 *
 * With `params.closeOrders` (a whole detach only; the caller refuses it with `erp`), every order
 * the ERPs hold is closed off too, before a reset wipes them, by the one reset rule
 * (lib/close-orders.js, lib/reset-rule.js; AB-16n): canceled, or refunded offline so it closes,
 * its open returns closed. Each is marked closed before the first Commerce write, and the answer
 * carries `closed`.
 *
 * @param {object} params action params; `erp` the one ERP to undo; `closeOrders` true to close
 * @param {object} deps `{ erps?, commerce: { clearExtOrderId, unholdIfHeld, getCompany, setCompanyCreditLimit, setCompanyCustomAttributes, setCompanyStatus, setProductName, setProductPrice, setStock, findOrderByIncrementId, orders: { get, cancel, comment } }, erp: { listOrders }, ledger, tierPrices: { revertTierPrice }, balance: { decreaseCompanyBalance }, orderClient?: { listOrderReturns, getReturn, updateReturn, refundOrder }, orderParts?, today?, current?: { productsNow, quantitiesNow, getCompany, getCompanyCredit } }` (`current` lets `reverted.editedSince` name what was edited since, AB-83)
 * @returns {Promise<{ erp?: string, reverted: object, orders: { cleared: number, failed: object[] }, holds: { released: number, failed: object[] }, closed?: object }>}
 */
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

/**
 * A reset starts the Admin page's Activity again (AB-16n): its history and scheduled-run records
 * describe ERP records the reset is about to wipe. The history goes and each job's last run is
 * forgotten (it keeps the moment it last ran for, so the reset does not make it due:
 * lib/scheduled-runs.js clearScheduledRuns), and one line says the reset happened and what it
 * closed. Only for a reset (closeOrders), never for removing the integration.
 */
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

/**
 * The one line a reset leaves on the Admin page's Activity: only what it did, so a reset of an
 * empty store does not read "0 orders canceled, 0 refunded".
 * @param {string} day the reset's day, YYYY-MM-DD
 * @param {{ cancelled: number, refunded?: number, commented: number, returnsClosed?: number }}
 *   closed what closeOrders closed
 * @returns {string}
 */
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

/** What the close needs beyond detach's own collaborators: the day, UTC, as YYYY-MM-DD. */
function closeDeps(deps) {
  return {
    ...deps,
    today: deps.today ?? (() => new Date().toISOString().slice(0, 10)),
  };
}

/**
 * Every order each ERP lists, each with the Commerce order id it is (`commerceOrderId`); a list
 * that cannot be read is reported and the rest go on.
 */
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

/**
 * The ERP keeps the customer's order number, not Commerce's id (its contract version 16): each
 * order's Commerce id is found by that number, once per number. One Commerce does not have is
 * left out; one that cannot be read is reported and the rest go on.
 *
 * The reads run together: detach is a web action with a 60-second answer window, and one read at
 * a time over a store's worth of test orders outran it (Tailspin, 2026-10-02: a 504 and a reset
 * stopped before its wipe).
 */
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

/**
 * The ERPs whose orders detach reads. It undoes what the integration wrote for every ERP it
 * serves, so with several ERPs each is read at its own address with its own credential; with one,
 * the integration's own params, as before. With one ERP named, only that ERP's orders: a split
 * order carries no ERP number, so an ERP's own list names every order it numbered.
 */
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

/** Clear each order's ERP number once, and take off hold what the ERP holds for credit. */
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
