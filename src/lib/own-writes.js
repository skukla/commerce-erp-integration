import { createHash } from "node:crypto";

import stateLib from "@adobe/aio-lib-state";

export const OWN_WRITE_TTL_SECONDS = 120;

const MS = 1000;

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetOwnWritesClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

const priceOf = (price) =>
  price === undefined || price === null ? null : Number(price);

function keyOf(sku, name, price) {
  const written = JSON.stringify([String(sku), name ?? null, priceOf(price)]);
  return `own-write-product.${createHash("sha256").update(written).digest("hex")}`;
}

export async function noteProductWrite(sku, { name, price }) {
  if (name === undefined && price === undefined) {
    return;
  }
  await (await state()).put(
    keyOf(sku, name, price),
    JSON.stringify({ at: new Date().toISOString() }),
    { ttl: OWN_WRITE_TTL_SECONDS },
  );
}

export const ERP_ECHO_TTL_SECONDS = 900;

const MAKES_DOCUMENT = new Set(["invoice", "shipment"]);

function changeKey({ erpId, salesOrder, kind, lines }) {
  const named = (lines ?? [])
    .map((l) => `${String(l.customerLineReference)}:${Number(l.qty)}`)
    .sort();
  const written = JSON.stringify([
    String(erpId),
    String(salesOrder),
    kind,
    named,
  ]);
  return `own-write-erp.${createHash("sha256").update(written).digest("hex")}`;
}

async function waiting(key) {
  const res = await (await state()).get(key);
  if (!res?.value) {
    return 0;
  }
  try {
    const { at, count } = JSON.parse(res.value);
    const fresh = Date.now() - Date.parse(at) < ERP_ECHO_TTL_SECONDS * MS;
    return fresh ? Number(count) || 0 : 0;
  } catch {
    return 0;
  }
}

async function setWaiting(key, count) {
  const client = await state();
  if (count <= 0) {
    await client.delete(key);
    return;
  }
  await client.put(
    key,
    JSON.stringify({ at: new Date().toISOString(), count }),
    { ttl: ERP_ECHO_TTL_SECONDS },
  );
}

const madeIt = (kind, res) =>
  MAKES_DOCUMENT.has(kind) ? res?.status === 201 : Boolean(res?.ok);

export async function sentToErp(change, send) {
  const key = changeKey(change);
  await setWaiting(key, (await waiting(key)) + 1);
  let res;
  try {
    res = await send();
  } finally {
    if (!madeIt(change.kind, res)) {
      await setWaiting(key, (await waiting(key)) - 1);
    }
  }
  return res;
}

export async function isErpEcho(change) {
  const key = changeKey(change);
  const count = await waiting(key);
  if (count === 0) {
    return false;
  }
  await setWaiting(key, count - 1);
  return true;
}

async function live(key) {
  const res = await (await state()).get(key);
  if (!res?.value) {
    return false;
  }
  try {
    const age = Date.now() - Date.parse(JSON.parse(res.value).at);
    return age < OWN_WRITE_TTL_SECONDS * MS;
  } catch {
    return false;
  }
}

export async function isOwnProductWrite(sku, { name, price }) {
  const found = await Promise.all(
    [
      keyOf(sku, name, price),
      keyOf(sku, name, undefined),
      keyOf(sku, undefined, price),
    ].map(live),
  );
  return found.some(Boolean);
}
