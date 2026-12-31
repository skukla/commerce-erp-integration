import stateLib from "@adobe/aio-lib-state";

import { SINGLE_ERP_ID } from "#lib/erps";
import { withStateLock } from "#lib/state-lock";

const KEY = "erp-key-map";
export const LOCK_KEY = "erp-key-map-lock";
const TTL_SECONDS = 365 * 24 * 60 * 60;
const KINDS = new Set(["customer"]);
const COMMERCE_ID = /^\d+$/u;
const MAX_ENTRIES = 5000;
const ERP_ID = /^[a-z][a-z0-9-]{0,62}$/u;

const erpOf = (entry) => entry.erpId ?? SINGLE_ERP_ID;

function stored(commerce, erp, erpId) {
  return erpId && erpId !== SINGLE_ERP_ID
    ? { commerce, erp, erpId, kind: "customer" }
    : { commerce, erp, kind: "customer" };
}

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetKeyMapClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

export async function readKeyMap() {
  const res = await (await state()).get(KEY);
  if (!res?.value) {
    return [];
  }
  try {
    return JSON.parse(res.value);
  } catch {
    return [];
  }
}

async function writeKeyMap(entries) {
  await (await state()).put(KEY, JSON.stringify(entries), { ttl: TTL_SECONDS });
}

function entryProblem(entry, index) {
  if (!KINDS.has(entry?.kind)) {
    return `entry ${index}: kind must be one of ${[...KINDS].join(", ")}`;
  }
  if (!COMMERCE_ID.test(String(entry.commerce ?? ""))) {
    return `entry ${index}: commerce must be a Commerce id (digits)`;
  }
  if (typeof entry.erp !== "string" || entry.erp.trim() === "") {
    return `entry ${index}: erp must be the ERP's number`;
  }
  if (entry.erpId !== undefined && !ERP_ID.test(String(entry.erpId))) {
    return `entry ${index}: erpId must be the ERP list's id (lower-case letters, digits, hyphens)`;
  }
  return null;
}

function duplicateProblem(entries) {
  for (const side of ["commerce", "erp"]) {
    const seen = new Set();
    for (const entry of entries) {
      const key = `${entry.kind}|${erpOf(entry)}|${entry[side]}`;
      if (seen.has(key)) {
        return `${side} ${entry[side]} is paired twice in ERP ${erpOf(entry)}`;
      }
      seen.add(key);
    }
  }
  return null;
}

export function keyMapProblem(entries) {
  if (!Array.isArray(entries)) {
    return "entries is a list of { kind, commerce, erp }";
  }
  if (entries.length > MAX_ENTRIES) {
    return `entries holds at most ${MAX_ENTRIES} rows`;
  }
  for (const [index, entry] of entries.entries()) {
    const problem = entryProblem(entry, index);
    if (problem) {
      return problem;
    }
  }
  return duplicateProblem(entries);
}

export async function replaceKeyMap(entries, lockOptions) {
  await withStateLock(
    await state(),
    LOCK_KEY,
    () =>
      writeKeyMap(
        entries.map((e) => stored(String(e.commerce), e.erp, e.erpId)),
      ),
    lockOptions,
  );
}

export async function pairCustomer(
  commerceId,
  erpNumber,
  erpId = SINGLE_ERP_ID,
  lockOptions = {},
) {
  const commerce = String(commerceId);
  await withStateLock(
    await state(),
    LOCK_KEY,
    async () => {
      const rest = (await readKeyMap()).filter(
        (e) =>
          !(
            e.kind === "customer" &&
            erpOf(e) === erpId &&
            (e.commerce === commerce || e.erp === erpNumber)
          ),
      );
      await writeKeyMap([...rest, stored(commerce, erpNumber, erpId)]);
    },
    lockOptions,
  );
}

export async function erpCustomerOf(commerceId, erpId = SINGLE_ERP_ID) {
  const commerce = String(commerceId);
  const row = (await readKeyMap()).find(
    (e) =>
      e.kind === "customer" && erpOf(e) === erpId && e.commerce === commerce,
  );
  return row?.erp ?? null;
}

export async function commerceCompanyOf(erpNumber, erpId = SINGLE_ERP_ID) {
  const row = (await readKeyMap()).find(
    (e) => e.kind === "customer" && erpOf(e) === erpId && e.erp === erpNumber,
  );
  return row?.commerce ?? null;
}

export async function companyOfErpEvent(data = {}) {
  const mapped = data.partnerId
    ? await commerceCompanyOf(data.partnerId, data.erpId ?? SINGLE_ERP_ID)
    : null;
  return mapped ?? null;
}
