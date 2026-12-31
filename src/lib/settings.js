import { getCommerceInstance } from "@adobe/aio-commerce-lib-app";
import {
  byCodeAndLevel,
  byScopeId,
  byStoreViewId,
  getConfiguration,
  getScopeTree,
  initialize,
  setConfiguration,
  syncCommerceScopes,
} from "@adobe/aio-commerce-lib-config";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

import appConfig from "#app.commerce.config";
import { isTimeZone } from "#lib/schedule";

const SCHEMA = appConfig.businessConfig.schema;

export const SETTING_DEFAULTS = Object.freeze(
  Object.fromEntries(SCHEMA.map((field) => [field.name, field.default])),
);

const SETTING_TYPES = Object.freeze(
  Object.fromEntries(SCHEMA.map((field) => [field.name, field.type])),
);

const LIST_VALUES = Object.freeze(
  Object.fromEntries(
    SCHEMA.filter((field) => field.type === "list").map((field) => [
      field.name,
      field.options.map((option) => option.value),
    ]),
  ),
);

export const TEXT_RULES = Object.freeze({
  orders_confirm_status: {
    pattern: /^[a-z][a-z0-9_]*$/u,
    words:
      "a status code as created at Stores → Settings → Order Status, like erp_confirmed, or blank for a note only",
  },
  schedule_prices_time: {
    blankAllowed: false,
    pattern: /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u,
    words: "a time of day as HH:MM in 24 hours, like 02:00 or 18:30",
  },
  schedule_timezone: {
    blankAllowed: false,
    valid: isTimeZone,
    words: "an IANA timezone name, like UTC or America/Chicago",
  },
  structure_order_prefix: {
    pattern: /^[A-Z0-9]{1,6}$/u,
    words:
      "one to six upper-case letters or digits, like ACME, or blank to derive it from the ERP's name",
  },
  structure_owns_attribute: {
    pattern: /^[a-z0-9_]+=[^=\s]+$/u,
    words: "an attribute code and a value, as erp_owner=ACME, or blank",
  },
  structure_owns_websites: {
    pattern: /^[a-z][a-z0-9_]*(,\s*[a-z][a-z0-9_]*)*$/u,
    words: "comma-separated website codes, like base, eu, or blank",
  },
  structure_sales_org: {
    blankAllowed: false,
    pattern: /^[A-Z0-9]{4}$/u,
    words: "exactly four upper-case letters or digits, like 1000 or EU01",
  },
});

function valueProblem(name, value) {
  const type = SETTING_TYPES[name];
  if (type === "boolean") {
    return typeof value === "boolean"
      ? null
      : `${name} must be true, false or null`;
  }
  if (typeof value !== "string") {
    return `${name} must be text or null`;
  }
  if (type === "list") {
    return LIST_VALUES[name].includes(value)
      ? null
      : `${name} must be one of ${LIST_VALUES[name].join(", ")}`;
  }
  const rule = TEXT_RULES[name];
  if (!rule) {
    return null;
  }
  if (value === "") {
    return rule.blankAllowed === false ? `${name} must be ${rule.words}` : null;
  }
  const fits = rule.valid ? rule.valid(value) : rule.pattern.test(value);
  return fits ? null : `${name} must be ${rule.words}`;
}

const CACHE_MS = 60_000;
const DEFAULT_SCOPE = byCodeAndLevel("global", "global");
const cache = new Map();

export function clearSettingsCache() {
  cache.clear();
}

function ready() {
  initialize({ schema: SCHEMA });
}

function valuesOf(config) {
  return Object.fromEntries(config.map((entry) => [entry.name, entry.value]));
}

async function readScope(selector) {
  const { config } = await getConfiguration(selector);
  return { ...SETTING_DEFAULTS, ...valuesOf(config) };
}

export async function settingsFor(storeViewId, logger) {
  const id = Number(storeViewId);
  const key = Number.isInteger(id) && id > 0 ? id : "default";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return hit.values;
  }
  const selectors =
    key === "default" ? [DEFAULT_SCOPE] : [byStoreViewId(key), DEFAULT_SCOPE];
  let values = { ...SETTING_DEFAULTS };
  try {
    ready();
    values = await readFirst(selectors);
  } catch (error) {
    logger?.warn(`settings unreadable, using defaults: ${error.message}`);
  }
  cache.set(key, { at: Date.now(), values });
  return values;
}

export async function websiteSettings(websiteCode, logger) {
  let values = { ...SETTING_DEFAULTS };
  try {
    ready();
    values = await readFirst([
      byCodeAndLevel(websiteCode, "website"),
      DEFAULT_SCOPE,
    ]);
  } catch (error) {
    logger?.warn(
      `settings for website ${websiteCode} unreadable, using defaults: ${error.message}`,
    );
  }
  return values;
}

export async function resolvedSettings(websiteCodes, logger) {
  const entries = [];
  for (const code of websiteCodes) {
    // biome-ignore lint/performance/noAwaitInLoops: a handful of websites, read in order
    entries.push([code, await websiteSettings(code, logger)]);
  }
  return {
    default: await settingsFor(null, logger),
    websites: Object.fromEntries(entries),
  };
}

async function readFirst([selector, ...rest]) {
  try {
    return await readScope(selector);
  } catch (error) {
    if (rest.length === 0) {
      throw error;
    }
    return readFirst(rest);
  }
}

async function commerceParams(params) {
  const instance = await getCommerceInstance();
  return {
    auth: resolveImsAuthParams(params),
    config: { baseUrl: instance.baseUrl, flavor: instance.env },
  };
}

const hasCommerceScopes = (tree) =>
  tree.some(
    (node) => node.level === "commerce" && (node.children?.length ?? 0) > 0,
  );

export async function settingScopes(params, { refresh = false } = {}) {
  ready();
  const { scopeTree } = await getScopeTree();
  const read = hasCommerceScopes(scopeTree);
  if (read && !refresh) {
    return { tree: scopeTree };
  }
  const synced = await syncCommerceScopes(await commerceParams(params));
  if (!synced.error) {
    return { tree: synced.scopeTree };
  }
  return {
    note: read
      ? `Commerce's websites could not be read again (${synced.error}); the list is the last one read.`
      : `Commerce's websites could not be read (${synced.error}); only Default Config can be set until they are.`,
    tree: scopeTree,
  };
}

const selectorFor = (scopeId) => (scopeId ? byScopeId(scopeId) : DEFAULT_SCOPE);

export async function settingsPage(params, scopeId, { refresh = false } = {}) {
  const { tree: scopes, note } = await settingScopes(params, { refresh });
  const { scope, config } = await getConfiguration(selectorFor(scopeId));
  return {
    fields: SCHEMA.map(({ name, label, description, type, options }) => ({
      default: SETTING_DEFAULTS[name],
      description,
      label,
      name,
      ...(options ? { options } : {}),
      type,
    })),
    scope,
    scopes,
    ...(note ? { scopesNote: note } : {}),
    values: config.map(({ name, value, origin }) => ({ name, origin, value })),
  };
}

export function saveProblem(changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return "values must be an object of setting names";
  }
  const names = Object.keys(changes);
  if (names.length === 0) {
    return "nothing to save";
  }
  for (const name of names) {
    if (!(name in SETTING_DEFAULTS)) {
      return `${name} is not a setting`;
    }
    const value = changes[name];
    if (value === null) {
      continue;
    }
    const problem = valueProblem(name, value);
    if (problem) {
      return problem;
    }
  }
  return null;
}

export async function saveSettings(scopeId, changes) {
  ready();
  const config = Object.entries(changes).map(([name, value]) => ({
    name,
    value,
  }));
  await setConfiguration({ config }, selectorFor(scopeId));
  clearSettingsCache();
}
