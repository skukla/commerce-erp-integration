import { paramsForErp } from "#adapters/contract";
import { askErp, changeOnErpOrder } from "#lib/commerce-changes";
import { erp as erpClient } from "#lib/erp";
import { loadErps } from "#lib/erps";
import { readOrderParts } from "#lib/order-parts";

const OK = 200;
const BAD_REQUEST = 400;
const UNAVAILABLE = 503;

function openParts(record, erps) {
  return erps
    .map((entry) => ({ entry, part: record.parts[entry.id] }))
    .filter(({ part }) => part?.erpNumber && part.status !== "cancelled");
}

async function tellPart(params, order, { entry, part }, client) {
  const erpParams = paramsForErp(params, entry);
  const deps = { erp: client, erpId: entry.id };
  const own = await askErp(erpParams, part.erpNumber, deps);
  const result =
    own.answer ?? (await changeOnErpOrder(erpParams, order, own, deps));
  return { ...result, message: `${entry.name}: ${result.message}` };
}

function combine(results) {
  const message = results.map((r) => r.message).join(" ");
  const has = (outcome) => results.some((r) => r.outcome === outcome);
  if (has("held")) {
    return { message, outcome: "held", statusCode: UNAVAILABLE };
  }
  if (has("dropped")) {
    return { message, outcome: "dropped", statusCode: BAD_REQUEST };
  }
  return { message, outcome: has("sent") ? "sent" : "skipped", statusCode: OK };
}

export async function orderChangeToParts(params, order, deps = {}) {
  const erps = deps.erps ?? (await loadErps(params));
  if (erps.length <= 1 || order?._isNew === true || !order?.increment_id) {
    return null;
  }
  const open = openParts(await readOrderParts(order.increment_id), erps);
  if (open.length === 0) {
    return null;
  }
  const client = deps.erp ?? erpClient;
  const results = [];
  for (const part of open) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, like the router
    results.push(await tellPart(params, order, part, client));
  }
  const erpIds = open
    .filter((_, index) => results[index].outcome !== "skipped")
    .map(({ entry }) => entry.id);
  return {
    ...combine(results),
    erpIds,
    orderRef: String(order.increment_id),
  };
}
