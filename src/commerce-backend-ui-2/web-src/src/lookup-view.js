const NOT_FOUND = " · not found";

const heading = (name, found) => (found ? name : `${name}${NOT_FOUND}`);

function productNote(answer, erps) {
  if (answer.owner) {
    return `${answer.owner.name} owns this product.`;
  }
  const claims = (answer.owners ?? []).map(
    (id) => erps.find((e) => e.id === id)?.name ?? id,
  );
  return claims.length > 1
    ? `${claims.join(" and ")} both claim this product; fix the setup. No ERP was asked.`
    : "No ERP owns this product, so no ERP was asked.";
}

function sideBySide(answer, erpName, note) {
  const rows = answer.rows.map((row) => ({
    cells: [row.commerce, row.erp],
    label: row.label,
  }));
  if (answer.erpHash) {
    rows.push({
      cells: [null, answer.erpHash],
      code: true,
      label: `In ${erpName}`,
    });
  }
  return {
    columns: [
      answer.key,
      heading("Commerce", answer.found.commerce),
      heading(erpName, answer.found.erp),
    ],
    note,
    rows,
  };
}

function companyAcross(answer) {
  const [first] = answer.erps;
  const rows = first.rows.map((row, index) => ({
    cells: [
      row.commerce,
      ...answer.erps.map((side) => side.rows[index]?.erp ?? null),
    ],
    label: row.label,
  }));
  if (answer.erps.some((side) => side.erpHash)) {
    rows.push({
      cells: [null, ...answer.erps.map((side) => side.erpHash ?? null)],
      code: true,
      label: "In the ERP",
    });
  }
  return {
    columns: [
      answer.key,
      heading("Commerce", first.found.commerce),
      ...answer.erps.map((side) => heading(side.erpName, side.found.erp)),
    ],
    note: null,
    rows,
  };
}

export function lookupTable(answer, erpName, erps) {
  if (answer.erps) {
    return companyAcross(answer);
  }
  if (!(erps && "owners" in answer)) {
    return sideBySide(answer, erpName, null);
  }
  const note = productNote(answer, erps);
  return answer.owner
    ? sideBySide(answer, answer.owner.name, note)
    : sideBySide(
        { ...answer, found: { ...answer.found, erp: true } },
        "ERP",
        note,
      );
}

export function lookupFound(answer) {
  const sides = answer?.erps ?? [answer];
  return sides.some((side) => side?.found?.commerce || side?.found?.erp);
}
