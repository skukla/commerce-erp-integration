import { erpById } from "#lib/erps";
import { readOrderParts } from "#lib/order-parts";
import { inPart } from "#router/part-fulfilment";
import { findPart } from "#router/part-outcomes";

export const asList = (items) =>
  Array.isArray(items) ? items : Object.values(items ?? {});

export function parentsOf(order) {
  return new Map(
    asList(order?.items).map((item) => [
      Number(item.item_id),
      Number(item.parent_item_id ?? item.item_id),
    ]),
  );
}

export function movesByLine(qtyByLine, parents) {
  return (rma) => {
    const moves = new Map();
    for (const item of asList(rma.items)) {
      const id = Number(item.order_item_id);
      const line = parents.get(id) ?? id;
      if (qtyByLine.has(line)) {
        moves.set(Number(item.entity_id), qtyByLine.get(line));
      }
    }
    return moves;
  };
}

export function routedItemsOf(record) {
  const pieces = Object.values(record?.pieces ?? {});
  return (rma) =>
    new Set(
      pieces.length > 0
        ? pieces.flatMap((p) => (p.items ?? []).map((i) => i.returnItemId))
        : asList(rma.items).map((item) => Number(item.entity_id)),
    );
}

export function lineInPart(part, itemId, parentId, sku) {
  return inPart(part, itemId, sku) || inPart(part, parentId, sku);
}

export async function senderOf(erps, data) {
  if (erps.length <= 1) {
    return { erp: erps[0], matched: true, part: null };
  }
  const record = await readOrderParts(data.incrementId);
  if (Object.keys(record.parts).length === 0) {
    return {
      matched: false,
      reason: `order ${data.incrementId} was not routed`,
    };
  }
  const erpId = findPart(record, data);
  const erp = erpId ? erpById(erps, erpId) : null;
  if (!erp) {
    return {
      matched: false,
      reason: `order ${data.incrementId}: no part for ERP ${data.erpId ?? "(unnamed)"} sales order ${data.erpNumber}`,
    };
  }
  return { erp, matched: true, part: record.parts[erpId] };
}
