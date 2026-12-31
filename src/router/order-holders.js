import { paramsForErp } from "#adapters/contract";
import { erpById, eventErpId } from "#lib/erps";
import { readOrderParts } from "#lib/order-parts";
import { splitExtOrderId } from "#lib/structure";

export async function orderHolders(params, erps, order) {
  const { parts } = await readOrderParts(order.incrementId);
  const routed = erps
    .filter((entry) => parts[entry.id]?.erpNumber)
    .map((entry) => ({ entry, number: parts[entry.id].erpNumber }));
  if (routed.length > 0) {
    return routed;
  }
  const { number } = splitExtOrderId(order.extOrderId);
  const first = erpById(erps, eventErpId(erps));
  if (number && first) {
    return [{ entry: first, number }];
  }
  if (!(order.searchAll && order.byReference)) {
    return [];
  }
  return searchByReference(params, erps, order.byReference);
}

async function searchByReference(params, erps, byReference) {
  const found = [];
  for (const entry of erps) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, few ERPs
    const number = await byReference(paramsForErp(params, entry));
    if (number) {
      found.push({ entry, number });
    }
  }
  return found;
}
