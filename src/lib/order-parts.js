import stateLib from "@adobe/aio-lib-state";

import { releaseLock, takeLock } from "#lib/state-lock";

const TTL_SECONDS = 365 * 24 * 60 * 60;

export const FINAL_OUTCOMES = Object.freeze(["sent", "skipped", "dropped"]);

export function partStatusOf(outcome) {
  return outcome.outcome === "dropped"
    ? { refused: true, status: "failed" }
    : { status: outcome.outcome };
}

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetOrderPartsClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

const PARTS_PREFIX = "order-parts-";
const CLOSED_PREFIX = "order-reset-closed-";

const keySafe = (incrementId) =>
  String(incrementId).replace(/[^A-Za-z0-9_-]/gu, "_");

export function orderPartsKey(incrementId) {
  return `${PARTS_PREFIX}${keySafe(incrementId)}`;
}

export async function listOrderPartsIds() {
  const ids = [];
  for await (const page of (await state()).list({
    match: `${PARTS_PREFIX}*`,
  })) {
    ids.push(...page.keys.map((key) => key.slice(PARTS_PREFIX.length)));
  }
  return ids;
}

export async function deleteOrderParts(incrementId) {
  const client = await state();
  const key = orderPartsKey(incrementId);
  if (!(await client.get(key))?.value) {
    return false;
  }
  await client.delete(key);
  return true;
}

export async function markClosedByReset(incrementId, day) {
  await (await state()).put(
    `${CLOSED_PREFIX}${keySafe(incrementId)}`,
    JSON.stringify({ day }),
    { ttl: TTL_SECONDS },
  );
}

export async function closedByReset(incrementId) {
  const res = await (await state()).get(
    `${CLOSED_PREFIX}${keySafe(incrementId)}`,
  );
  if (!res?.value) {
    return null;
  }
  try {
    return JSON.parse(res.value);
  } catch {
    return { day: "unknown" };
  }
}

export async function readOrderParts(incrementId) {
  const res = await (await state()).get(orderPartsKey(incrementId));
  const empty = { conflicts: [], parts: {}, unrouted: [] };
  if (!res?.value) {
    return empty;
  }
  try {
    return { ...empty, ...JSON.parse(res.value) };
  } catch {
    return empty;
  }
}

export async function writeOrderParts(incrementId, record) {
  await (await state()).put(
    orderPartsKey(incrementId),
    JSON.stringify(record),
    {
      ttl: TTL_SECONDS,
    },
  );
}

function lockKey(incrementId) {
  return `order-invoice-lock-${String(incrementId).replace(/[^A-Za-z0-9_-]/gu, "_")}`;
}

export async function lockOrder(incrementId, options = {}) {
  return takeLock(await state(), lockKey(incrementId), options);
}

export async function unlockOrder(incrementId, token) {
  return releaseLock(await state(), lockKey(incrementId), token);
}
