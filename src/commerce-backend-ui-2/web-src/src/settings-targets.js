import { erpFields, integrationFields } from "#web/settings-fields.js";
import {
  erpValues,
  ownerAttributeOf,
  ownershipGap,
  pendingChanges,
} from "#web/settings-view.js";

export const INTEGRATION = "";

const EMPTY_IS_UNSET = new Set([
  "structure_order_prefix",
  "structure_owns",
  "structure_owns_attribute",
  "structure_owns_websites",
]);

export function settingsTargets({
  edits,
  entries,
  erpInfo,
  page,
  scopeLevel,
  websiteCode,
}) {
  if (!page) {
    return [];
  }
  const own = (id) => edits[id] ?? {};
  const integration = {
    erp: erpInfo.several ? null : erpInfo.erps[0],
    fields: integrationFields(page, own(INTEGRATION), scopeLevel),
    id: INTEGRATION,
    values: page.values,
  };
  const erps = erpInfo.several
    ? entries.map((entry) => {
        const values = erpValues(entry, websiteCode, page.values);
        return {
          entry,
          erp: entry,
          fields: erpFields(page, values, own(entry.id)),
          id: entry.id,
          values,
        };
      })
    : [];
  return [integration, ...erps].map((target) => ({
    ...target,
    changes: pendingChanges(target.values, own(target.id)),
  }));
}

export const anyChanges = (targets) =>
  targets.some((target) => Object.keys(target.changes).length > 0);

export function firstGap(targets) {
  for (const target of targets) {
    const gap = ownershipGap(target.fields);
    if (gap) {
      return { ...gap, target: target.id };
    }
  }
  return null;
}

export function editOf(target, current, name, value) {
  const unset =
    target.id !== INTEGRATION && EMPTY_IS_UNSET.has(name) && value === "";
  const blank = !String(
    target.fields.get("structure_owns_attribute")?.value ?? "",
  );
  const attribute =
    name === "structure_owns" && value === "attribute" && blank
      ? {
          structure_owns_attribute: ownerAttributeOf(target.erp?.id ?? "erp"),
        }
      : {};
  return { ...current, [name]: unset ? null : value, ...attribute };
}
