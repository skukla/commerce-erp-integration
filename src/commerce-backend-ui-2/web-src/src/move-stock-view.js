export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

export function moveIntro(count, erpName, erpNames) {
  const selected = `${plural(count, "product", "products")} selected.`;
  if (erpNames?.length > 1) {
    return `${selected} The move is made in Commerce and sent at once to the ERP that owns each product (${erpNames.join(" or ")}).`;
  }
  return `${selected} The move is made in Commerce and sent to ${erpName} at once.`;
}

export function nowhereToMove({ owners = [], sources }) {
  if (owners.length === 0 || sources.length > 1) {
    return null;
  }
  return owners.length === 1
    ? `${owners[0]} has no second warehouse to move this stock to.`
    : `These products belong to ${owners.join(" and ")}, which do not share two warehouses. Select one ERP's products at a time.`;
}

export function movedSummary(answer, erpName) {
  const moved = plural(answer.moved.length, "product", "products");
  if (!answer.told) {
    return `${moved} moved, and ${erpName} has the new quantities.`;
  }
  const told = answer.told.map(
    (group) =>
      `${group.name} has the new quantities of ${plural(group.skus.length, "product", "products")} (${group.skus.join(", ")}).`,
  );
  const untold =
    answer.untold?.length > 0
      ? [`No ERP owns ${answer.untold.join(", ")}, so no ERP was told.`]
      : [];
  return [`${moved} moved.`, ...told, ...untold].join(" ");
}
