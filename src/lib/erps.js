import stateLib from "@adobe/aio-lib-state";

import { assertAdapter } from "#adapters/contract";
import * as demoErp from "#adapters/demo-erp/index";
import { authToKeep, erpAuthProblem } from "#lib/erp-auth";
import { applyErpSettingChanges, erpSettingsProblem } from "#lib/erp-settings";
import { ownershipProblem } from "#lib/structure";

const ADAPTERS = Object.freeze({
  "demo-erp": demoErp,
});

export const SINGLE_ERP_ID = "erp";

export function listErps(params = {}) {
  return [
    {
      adapter: "demo-erp",
      connection: { baseUrl: params.ERP_BASE_URL ?? null },
      id: SINGLE_ERP_ID,
      name: params.ERP_DISPLAY_NAME || "the ERP",
    },
  ];
}

export function erpById(erps, id) {
  return erps.find((entry) => entry.id === id) ?? null;
}

export function eventErpId(erps, erpId) {
  if (erps.length === 1) {
    return erps[0].id;
  }
  if (erpId) {
    return erpId;
  }
  return erpById(erps, SINGLE_ERP_ID) ? SINGLE_ERP_ID : null;
}

export function adapterFor(entry) {
  const adapter = ADAPTERS[entry?.adapter];
  if (!adapter) {
    throw new Error(`No adapter "${entry?.adapter}" for ERP ${entry?.id}.`);
  }
  return assertAdapter(adapter, entry.adapter);
}

const KEY = "erp-list";
const TTL_SECONDS = 365 * 24 * 60 * 60;
const MAX_ERPS = 50;
const ID = /^[a-z][a-z0-9-]{0,62}$/u;
const HTTPS = /^https:\/\/\S+$/u;

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetErpsClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

function stateAvailable() {
  return Boolean(statePromise) || Boolean(process.env.__OW_NAMESPACE);
}

export async function readStoredErps() {
  if (!stateAvailable()) {
    return [];
  }
  const res = await (await state()).get(KEY);
  if (!res?.value) {
    return [];
  }
  const entries = JSON.parse(res.value);
  return Array.isArray(entries) ? entries : [];
}

export async function loadErps(params = {}) {
  const stored = await readStoredErps();
  return stored.length > 0 ? stored : listErps(params);
}

export async function erpTold(params, ownerId) {
  const erps = await loadErps(params);
  const told =
    erps.find((e) => e.id === ownerId) ??
    (erps.length === 1 ? erps[0] : undefined);
  return told ? { id: told.id, name: told.name } : undefined;
}

function entryProblem(entry, index) {
  if (!ID.test(String(entry?.id ?? ""))) {
    return `entry ${index}: id must be lower-case letters, digits and hyphens, starting with a letter`;
  }
  if (typeof entry.name !== "string" || entry.name.trim() === "") {
    return `entry ${index}: name must be the ERP's name`;
  }
  if (!ADAPTERS[entry.adapter]) {
    return `entry ${index}: adapter must be one of ${Object.keys(ADAPTERS).join(", ")}`;
  }
  if (!HTTPS.test(String(entry.connection?.baseUrl ?? ""))) {
    return `entry ${index}: connection.baseUrl must be the ERP's https address`;
  }
  const auth = erpAuthProblem(entry.connection.auth);
  if (auth) {
    return `entry ${index}: ${auth}`;
  }
  const settings = erpSettingsProblem(entry.settings);
  return settings ? `entry ${index}: ${settings}` : null;
}

function duplicateProblem(entries) {
  const ids = new Set();
  const names = new Set();
  for (const entry of entries) {
    if (ids.has(entry.id)) {
      return `id ${entry.id} is used twice`;
    }
    const name = entry.name.trim().toLowerCase();
    if (names.has(name)) {
      return `name ${entry.name.trim()} is used twice`;
    }
    ids.add(entry.id);
    names.add(name);
  }
  return null;
}

export function erpsProblem(entries) {
  if (!Array.isArray(entries)) {
    return "entries is a list of { id, name, adapter, connection }";
  }
  if (entries.length === 0) {
    return "entries holds at least one ERP";
  }
  if (entries.length > MAX_ERPS) {
    return `entries holds at most ${MAX_ERPS} ERPs`;
  }
  for (const [index, entry] of entries.entries()) {
    const problem = entryProblem(entry, index);
    if (problem) {
      return problem;
    }
  }
  return duplicateProblem(entries);
}

export async function replaceErps(entries) {
  const stored = await readStoredErps();
  const clean = entries.map((e) => ({
    adapter: e.adapter,
    connection: connectionToStore(e, stored),
    id: e.id,
    name: e.name.trim(),
    ...(e.settings && Object.keys(e.settings).length > 0
      ? { settings: e.settings }
      : {}),
  }));
  await (await state()).put(KEY, JSON.stringify(clean), { ttl: TTL_SECONDS });
}

function connectionToStore(entry, stored) {
  const auth = authToKeep(entry, stored);
  return auth
    ? { auth, baseUrl: entry.connection.baseUrl }
    : { baseUrl: entry.connection.baseUrl };
}

export async function updateErpSettings(id, websiteCode, changes) {
  const stored = await readStoredErps();
  if (stored.length === 0) {
    return {
      problem:
        "no ERP list is stored; one ERP takes its settings from the integration's configuration",
    };
  }
  const index = stored.findIndex((e) => e.id === id);
  if (index < 0) {
    return { problem: `no ERP ${id} in the list` };
  }
  const settings = applyErpSettingChanges(
    stored[index].settings,
    websiteCode,
    changes,
  );
  const problem = erpSettingsProblem(settings) ?? ownershipProblem(settings);
  if (problem) {
    return { problem };
  }
  const { settings: _old, ...rest } = stored[index];
  const entry = Object.keys(settings).length > 0 ? { ...rest, settings } : rest;
  const next = stored.map((e, i) => (i === index ? entry : e));
  await replaceErps(next);
  return { entry };
}
