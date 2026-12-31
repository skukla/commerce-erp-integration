function codesOf(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(",");
  return list.map((code) => String(code).trim()).filter(Boolean);
}

export function scopeOf(params) {
  return {
    stores: codesOf(params.stores),
    websites: codesOf(params.websites),
  };
}

export const scopeIsEmpty = (scope) =>
  scope.stores.length === 0 && scope.websites.length === 0;

export function viewsInScope(structure, scope) {
  const unknown = [];
  const groupIds = new Set();
  for (const code of scope.websites ?? []) {
    const site = structure.websites.find(
      (w) => w.code === code && code !== "admin",
    );
    if (!site) {
      unknown.push(`website ${code}`);
      continue;
    }
    for (const group of structure.storeGroups) {
      if (Number(group.website_id) === Number(site.id)) {
        groupIds.add(Number(group.id));
      }
    }
  }
  for (const code of scope.stores ?? []) {
    const group = structure.storeGroups.find((g) => g.code === code);
    if (group) {
      groupIds.add(Number(group.id));
    } else {
      unknown.push(`store ${code}`);
    }
  }
  const viewIds = structure.storeViews
    .filter((view) => groupIds.has(Number(view.store_group_id)))
    .map((view) => Number(view.id))
    .sort((a, b) => a - b);
  return { unknown: unknown.sort(), viewIds };
}
