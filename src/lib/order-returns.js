import stateLib from "@adobe/aio-lib-state";

const TTL_SECONDS = 365 * 24 * 60 * 60;
const RETURNS_PREFIX = "order-returns-";
const CREDITS_PREFIX = "order-credits-";

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetOrderReturnsClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

const keySafe = (id) => String(id).replace(/[^A-Za-z0-9_-]/gu, "_");

export function orderReturnKey(returnId) {
  return `${RETURNS_PREFIX}${keySafe(returnId)}`;
}

export function orderCreditsKey(incrementId) {
  return `${CREDITS_PREFIX}${keySafe(incrementId)}`;
}

async function readJson(key, empty) {
  const res = await (await state()).get(key);
  if (!res?.value) {
    return empty;
  }
  try {
    return { ...empty, ...JSON.parse(res.value) };
  } catch {
    return empty;
  }
}

async function writeJson(key, value) {
  await (await state()).put(key, JSON.stringify(value), { ttl: TTL_SECONDS });
}

export function readOrderReturn(returnId) {
  return readJson(orderReturnKey(returnId), { pieces: {}, unrouted: [] });
}

export function writeOrderReturn(returnId, record) {
  return writeJson(orderReturnKey(returnId), record);
}

export function readOrderCredits(incrementId) {
  return readJson(orderCreditsKey(incrementId), { applied: {} });
}

export function writeOrderCredits(incrementId, record) {
  return writeJson(orderCreditsKey(incrementId), record);
}
