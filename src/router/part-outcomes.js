import { adapterFor, erpById, loadErps } from "#lib/erps";
import { readOrderParts, writeOrderParts } from "#lib/order-parts";
import { applyCombinedStatus } from "#router/combined-status";
import { addComment } from "#src/order/commerce-order-api-client";

export function findPart(record, { erpId, erpNumber }) {
  const parts = record?.parts ?? {};
  if (erpId) {
    return parts[erpId] ? erpId : null;
  }
  const holders = Object.entries(parts)
    .filter(([, part]) => erpNumber && part.erpNumber === String(erpNumber))
    .map(([id]) => id);
  return holders.length === 1 ? holders[0] : null;
}

export async function recordPartMessage(params, type, data, erpsGiven) {
  const erps = erpsGiven ?? (await loadErps(params));
  if (erps.length <= 1) {
    return null;
  }
  const incrementId = data?.incrementId;
  const record = await readOrderParts(incrementId);
  if (Object.keys(record.parts).length === 0) {
    return { matched: false, reason: `order ${incrementId} was not routed` };
  }
  const id = findPart(record, data);
  const erp = id ? erpById(erps, id) : null;
  if (!erp) {
    return {
      matched: false,
      reason: `order ${incrementId}: no part for ERP ${data.erpId ?? "(unnamed)"} sales order ${data.erpNumber}`,
    };
  }
  const outcome = adapterFor(erp).readOutcome({ data, type });
  if (!outcome) {
    return { matched: false, reason: `a ${type} message is not about a part` };
  }
  record.parts[id] = {
    ...record.parts[id],
    ...(outcome.erpNumber ? { erpNumber: outcome.erpNumber } : {}),
    message: outcome.message,
    status: outcome.outcome,
  };
  await writeOrderParts(incrementId, record);
  return { erp, matched: true, outcome, part: record.parts[id], record };
}

const ACTION_WORDS = Object.freeze({
  hold: "Order put On Hold",
  none: "",
  release: "Order taken off hold",
});

export async function handlePartMessage(
  params,
  type,
  data,
  orderId,
  deps = {},
) {
  const result = await recordPartMessage(params, type, data, deps.erps);
  if (!result?.matched) {
    return result;
  }
  const comment = deps.addComment ?? addComment;
  const apply = deps.applyCombinedStatus ?? applyCombinedStatus;
  const decision = await apply(params, orderId, result.record);
  const action = ACTION_WORDS[decision.action];
  const message = `${result.erp.name}: ${result.outcome.message}${action ? ` ${action}: ${decision.reason}.` : ""}`;
  await comment(params, orderId, {
    statusHistory: {
      comment: message,
      is_customer_notified: 0,
      is_visible_on_front: 0,
    },
  });
  return { matched: true, message };
}
