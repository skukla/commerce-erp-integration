import { dressErpField, dressField } from "#web/settings-view.js";

const OWN_OR_EMPTY = new Set([
  "structure_order_prefix",
  "structure_owns",
  "structure_owns_attribute",
  "structure_owns_websites",
]);

const OWNS_MODES = new Set(["", "all", "attribute", "websites"]);
const ownsShown = (field) =>
  field.name === "structure_owns" && !OWNS_MODES.has(String(field.value ?? ""))
    ? { ...field, value: "all" }
    : field;

function withEdit(dressed, edits, inheritedWhenCleared) {
  if (!(dressed.name in edits)) {
    return dressed;
  }
  if (edits[dressed.name] === null) {
    return { ...dressed, clearable: false, inherited: inheritedWhenCleared };
  }
  return {
    ...dressed,
    clearable: true,
    inherited: false,
    value: edits[dressed.name],
  };
}

export function integrationFields(page, edits, scopeLevel) {
  const values = new Map((page.values ?? []).map((v) => [v.name, v]));
  const atWebsite = scopeLevel !== "global";
  return new Map(
    (page.fields ?? []).map((field) => {
      const dressed = dressField(field, values.get(field.name), scopeLevel);
      return [field.name, withEdit(ownsShown(dressed), edits, atWebsite)];
    }),
  );
}

export function erpFields(page, values, edits) {
  const held = new Map(values.map((v) => [v.name, v]));
  const shown = new Map();
  for (const field of page.fields ?? []) {
    const value = held.get(field.name);
    if (!value) {
      continue;
    }
    if (OWN_OR_EMPTY.has(field.name)) {
      const own = {
        ...dressErpField(field, value),
        clearable: false,
        inherited: false,
        value: value.own ? value.value : "",
      };
      const edit = edits[field.name];
      shown.set(
        field.name,
        field.name in edits ? { ...own, value: edit ?? "" } : ownsShown(own),
      );
      continue;
    }
    shown.set(field.name, withEdit(dressErpField(field, value), edits, true));
  }
  return shown;
}
