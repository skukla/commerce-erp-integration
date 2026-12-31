const HIDDEN_CODES = new Set(["admin"]);

const DEFAULT_CHOICE = { id: "", label: "Default Config", level: "global" };

export function pendingChanges(values, edits) {
  const byName = new Map((values ?? []).map((value) => [value.name, value]));
  const changes = {};
  for (const [name, next] of Object.entries(edits ?? {})) {
    const held = byName.get(name);
    if (next === null) {
      if (held?.own !== false) {
        changes[name] = null;
      }
    } else if (!held || held.value !== next) {
      changes[name] = next;
    }
  }
  return changes;
}

export function websiteChoices(tree) {
  const websites = [];
  const visit = (node) => {
    if (node.level === "website") {
      if (node.is_editable !== false && !HIDDEN_CODES.has(node.code)) {
        websites.push({
          id: node.id,
          label: node.label ?? node.name ?? node.code,
          level: "website",
        });
      }
      return;
    }
    for (const child of node.children ?? []) {
      visit(child);
    }
  };
  for (const node of tree ?? []) {
    visit(node);
  }
  return [DEFAULT_CHOICE, ...websites];
}

export function settingsPath(scope, { refresh = false } = {}) {
  const query = new URLSearchParams();
  if (scope) {
    query.set("scope", scope);
  }
  if (refresh) {
    query.set("refresh", "true");
  }
  const asked = query.toString();
  return asked ? `settings?${asked}` : "settings";
}

export const SETTING_GROUPS = Object.freeze([
  {
    id: "orders",
    names: ["orders_send", "orders_hold_offline", "orders_confirm_status"],
    scope: "website",
  },
  {
    id: "salesOrg",
    names: ["structure_sales_org", "structure_sales_org_name"],
    scope: "website",
  },
  {
    id: "products",
    names: [
      "structure_owns",
      "structure_owns_attribute",
      "structure_owns_websites",
      "structure_order_prefix",
    ],
    scope: "global",
  },
  {
    id: "schedules",
    names: [
      "schedule_timezone",
      "schedule_prices_enabled",
      "schedule_prices_frequency",
      "schedule_prices_minute",
      "schedule_prices_weekday",
      "schedule_prices_time",
    ],
    scope: "global",
  },
]);

export const groupNames = (id) =>
  SETTING_GROUPS.find((group) => group.id === id)?.names ?? [];

export const settingScope = (name) =>
  SETTING_GROUPS.find((group) => group.names.includes(name))?.scope;

const READ_BY = {
  daily: new Set(["time"]),
  hourly: new Set(["minute"]),
  weekly: new Set(["weekday", "time"]),
};
const JOB_SETTING = /^schedule_([a-z]+)_([a-z]+)$/u;

export function scheduleNames(fields) {
  return groupNames("schedules").filter((name) => {
    const [, job, part] = JOB_SETTING.exec(name) ?? [];
    if (!job || part === "enabled") {
      return true;
    }
    if (fields.get(`schedule_${job}_enabled`)?.value !== true) {
      return false;
    }
    const frequency = fields.get(`schedule_${job}_frequency`)?.value;
    return part === "frequency" || Boolean(READ_BY[frequency]?.has(part));
  });
}

export function dressField(field, held, scopeLevel) {
  const atDefault = !scopeLevel || scopeLevel === "global";
  const inherited = atDefault ? false : held?.origin?.level !== scopeLevel;
  return {
    clearable: !(atDefault || inherited),
    description: field.description,
    inherited,
    label: field.label,
    name: field.name,
    ...(field.options ? { options: field.options } : {}),
    type: field.type ?? "boolean",
    value: held ? held.value : field.default,
  };
}

export const ERP_SETTING_NAMES = Object.freeze([
  "structure_owns",
  "structure_owns_attribute",
  "structure_owns_websites",
  "structure_order_prefix",
  "structure_sales_org",
  "structure_sales_org_name",
]);

export const ERP_WEBSITE_NAMES = new Set([
  "structure_sales_org",
  "structure_sales_org_name",
]);

export function websiteCodeOf(tree, scopeId) {
  if (!scopeId) {
    return;
  }
  let found;
  const visit = (node) => {
    if (node.id === scopeId) {
      found = node.code;
      return;
    }
    for (const child of node.children ?? []) {
      visit(child);
    }
  };
  for (const node of tree ?? []) {
    visit(node);
  }
  return found;
}

export function erpValues(entry, websiteCode, pageValues) {
  const settings = entry?.settings ?? {};
  const atWebsite = websiteCode ? (settings.websites?.[websiteCode] ?? {}) : {};
  const integration = new Map(
    (pageValues ?? []).map((value) => [value.name, value.value]),
  );
  return ERP_SETTING_NAMES.map((name) => {
    const set = websiteCode ? atWebsite[name] : settings[name];
    if (set !== undefined) {
      return { name, own: true, value: set };
    }
    const wider = websiteCode ? settings[name] : undefined;
    return {
      name,
      own: false,
      value: wider === undefined ? integration.get(name) : wider,
    };
  });
}

export function dressErpField(field, held) {
  const own = Boolean(held?.own);
  return {
    clearable: own,
    description: field.description,
    inherited: !own,
    label: field.label,
    name: field.name,
    ...(field.options ? { options: field.options } : {}),
    type: field.type ?? "boolean",
    value: held ? held.value : field.default,
  };
}

export function websiteOptions(tree) {
  return websiteChoices(tree)
    .filter((choice) => choice.level === "website")
    .map((choice) => ({
      code: websiteCodeOf(tree, choice.id),
      label: choice.label,
    }))
    .filter((option) => option.code);
}

export const ownerAttributeOf = (erpId) => `erp_owner=${erpId}`;

export function ownershipGap(fields) {
  const mode = fields.get("structure_owns")?.value;
  const blank = (name) => !String(fields.get(name)?.value ?? "").trim();
  if (mode === "attribute" && blank("structure_owns_attribute")) {
    return {
      name: "structure_owns_attribute",
      text: "Name the product attribute that marks this ERP's products, as erp_owner=ACME.",
    };
  }
  if (mode === "websites" && blank("structure_owns_websites")) {
    return {
      name: "structure_owns_websites",
      text: "Pick at least one website whose products this ERP owns.",
    };
  }
  return null;
}

export function erpGroupNames({ atDefault, several }, fields) {
  const mode = fields.get("structure_owns")?.value;
  const products = groupNames("products").filter(
    (name) =>
      !(
        (name === "structure_owns_attribute" && mode !== "attribute") ||
        (name === "structure_owns_websites" && mode !== "websites")
      ),
  );
  return [
    ...(several ? groupNames("salesOrg") : []),
    ...(atDefault ? products : []),
  ];
}
