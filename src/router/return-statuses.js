import { getReturn, updateReturn } from "#src/order/commerce-order-api-client";

export const RETURN_STATUS = Object.freeze({
  authorized: "authorized",
  closed: "processed_closed",
  partlyAuthorized: "partially_authorized",
  partlyReceived: "received_on_item",
  received: "received",
});

const ITEM_RANK = Object.freeze({
  approved: 3,
  authorized: 1,
  pending: 0,
  received: 2,
});

const RETURN_RANK = Object.freeze({
  authorized: 2,
  closed: 7,
  partially_authorized: 1,
  pending: 0,
  processed_closed: 6,
  received: 4,
  received_on_item: 3,
});

const STAGE_QTY = Object.freeze({
  approved: ["qty_approved", ["qty_authorized", "qty_returned"]],
  authorized: ["qty_authorized", []],
  received: ["qty_returned", ["qty_authorized"]],
});

const asList = (items) =>
  Array.isArray(items) ? items : Object.values(items ?? {});

function movedItem(item, stage, qty) {
  const rank = ITEM_RANK[item.status ?? "pending"];
  if (rank === undefined || rank >= ITEM_RANK[stage]) {
    return item;
  }
  const [field, earlier] = STAGE_QTY[stage];
  const moved = { ...item, [field]: qty, status: stage };
  for (const before of earlier) {
    if (!Number(item[before])) {
      moved[before] = qty;
    }
  }
  return moved;
}

function allAt(items, routed, rank) {
  return items
    .filter((item) => routed.has(Number(item.entity_id)))
    .every((item) => (ITEM_RANK[item.status ?? "pending"] ?? rank) >= rank);
}

function returnStatusFor(items, stage, routed, current) {
  if (stage === "approved") {
    return allAt(items, routed, ITEM_RANK.approved)
      ? RETURN_STATUS.closed
      : current;
  }
  const full =
    stage === "authorized" ? RETURN_STATUS.authorized : RETURN_STATUS.received;
  const partly =
    stage === "authorized"
      ? RETURN_STATUS.partlyAuthorized
      : RETURN_STATUS.partlyReceived;
  return allAt(items, routed, ITEM_RANK[stage]) ? full : partly;
}

export function nextReturn(rma, moves, stage, routed) {
  const before = asList(rma.items);
  const items = before.map((item) =>
    moves.has(Number(item.entity_id))
      ? movedItem(item, stage, moves.get(Number(item.entity_id)))
      : item,
  );
  const wanted = returnStatusFor(items, stage, routed, rma.status);
  const status =
    (RETURN_RANK[wanted] ?? 0) > (RETURN_RANK[rma.status] ?? 0)
      ? wanted
      : rma.status;
  const changed =
    status !== rma.status || items.some((item, i) => item !== before[i]);
  if (!changed) {
    return null;
  }
  const { comments: _comments, tracks: _tracks, ...whole } = rma;
  return { ...whole, items, status };
}

function writeOf(rma, next) {
  const before = new Map(
    asList(rma.items).map((i) => [Number(i.entity_id), i]),
  );
  return {
    ...next,
    items: next.items.filter(
      (item) => item !== before.get(Number(item.entity_id)),
    ),
  };
}

export async function moveReturnItems(params, returnId, change) {
  const deps = change.deps ?? {};
  const rma = await (deps.getReturn ?? getReturn)(params, returnId);
  const of = (value) => (typeof value === "function" ? value(rma) : value);
  const next = nextReturn(
    rma,
    of(change.moves),
    change.stage,
    of(change.routed),
  );
  if (!next) {
    return false;
  }
  await (deps.updateReturn ?? updateReturn)(
    params,
    returnId,
    writeOf(rma, next),
  );
  return true;
}
