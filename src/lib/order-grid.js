const WORDS = {
  failed: "Not sent",
  held: "Waiting for the ERP",
  sending: "Sending",
  sent: "Sent",
};

export function orderGridCell(record) {
  if (!record) {
    return;
  }
  const word = WORDS[record.outcome] ?? record.outcome;
  return record.erpNumber ? `${record.erpNumber} · ${word}` : word;
}

const PART_WORDS = {
  cancelled: "canceled",
  failed: "not sent",
  held: "waiting",
  sending: "sending",
  sent: "sent",
};

export function partsNumbersCell(record, erps) {
  const parts = record?.parts ?? {};
  const listed = erps.filter((entry) => parts[entry.id]).map((e) => e.id);
  const ids = [
    ...listed,
    ...Object.keys(parts).filter((id) => !listed.includes(id)),
  ];
  if (ids.length === 0) {
    return;
  }
  const each = ids.map((id) => {
    const part = parts[id];
    const name = erps.find((entry) => entry.id === id)?.name ?? id;
    return `${name} ${part.erpNumber ?? PART_WORDS[part.status] ?? part.status}`;
  });
  return ids.length > 1 ? `Split: ${each.join("; ")}` : each[0];
}
