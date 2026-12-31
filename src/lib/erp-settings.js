import { OWNS } from "#lib/structure";

export const PER_ERP_KEYS = Object.freeze([
  "structure_owns",
  "structure_owns_attribute",
  "structure_owns_websites",
  "structure_order_prefix",
  "structure_sales_org",
  "structure_sales_org_name",
]);

export const WEBSITE_KEYS = Object.freeze([
  "structure_sales_org",
  "structure_sales_org_name",
]);

const WEBSITE_CODE = /^[a-z][a-z0-9_]*$/u;
const OWNS_MODES = new Set(Object.values(OWNS));

function pick(values, keys) {
  return Object.fromEntries(
    keys
      .filter((key) => values?.[key] !== undefined && values[key] !== null)
      .map((key) => [key, values[key]]),
  );
}

export function withErpSettings(base, entry, websiteCode) {
  const own = entry?.settings ?? {};
  return {
    ...base,
    ...pick(own, PER_ERP_KEYS),
    ...(websiteCode ? pick(own.websites?.[websiteCode], WEBSITE_KEYS) : {}),
  };
}

function valueProblem(key, value) {
  if (typeof value !== "string") {
    return `${key} must be text`;
  }
  if (key === "structure_owns" && !OWNS_MODES.has(value)) {
    return `structure_owns must be one of ${[...OWNS_MODES].join(", ")}`;
  }
  return null;
}

function valuesProblem(values, keys, where) {
  for (const [key, value] of Object.entries(values ?? {})) {
    if (!keys.includes(key)) {
      return `${key} cannot be set ${where}`;
    }
    const problem = valueProblem(key, value);
    if (problem) {
      return problem;
    }
  }
  return null;
}

export function erpSettingsProblem(settings) {
  if (settings === undefined) {
    return null;
  }
  if (typeof settings !== "object" || settings === null) {
    return "settings is an object of per-ERP settings";
  }
  const { websites, ...own } = settings;
  const problem = valuesProblem(own, PER_ERP_KEYS, "on an ERP");
  if (problem) {
    return problem;
  }
  for (const [code, values] of Object.entries(websites ?? {})) {
    if (!WEBSITE_CODE.test(code)) {
      return `website ${code} is not a website code`;
    }
    const inWebsite = valuesProblem(values, WEBSITE_KEYS, "per website");
    if (inWebsite) {
      return inWebsite;
    }
  }
  return null;
}

function applied(values, changes) {
  const next = { ...values };
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete next[key];
    } else {
      next[key] = value;
    }
  }
  return next;
}

export function applyErpSettingChanges(settings, websiteCode, changes) {
  const { websites = {}, ...own } = settings ?? {};
  const nextOwn = websiteCode ? own : applied(own, changes);
  const nextWebsites = { ...websites };
  if (websiteCode) {
    nextWebsites[websiteCode] = applied(websites[websiteCode], changes);
  }
  for (const [code, values] of Object.entries(nextWebsites)) {
    if (Object.keys(values).length === 0) {
      delete nextWebsites[code];
    }
  }
  return Object.keys(nextWebsites).length > 0
    ? { ...nextOwn, websites: nextWebsites }
    : nextOwn;
}
