const WAITING = Object.freeze(["held", "failed", "cancelled"]);

const RESENDABLE = Object.freeze(["held", "failed"]);

const lines = (n) => `${n} ${n === 1 ? "line" : "lines"}`;

export function partsSummary(record) {
  const statuses = Object.values(record?.parts ?? {}).map((p) => p.status);
  if (statuses.length === 0) {
    return;
  }
  const waiting = WAITING.map((status) => [
    status,
    statuses.filter((s) => s === status).length,
  ])
    .filter(([, count]) => count > 0)
    .map(([status, count]) => `${count} ${status}`);
  const pieces =
    waiting.length > 0
      ? waiting
      : [
          `${statuses.filter((s) => s === "sent").length} of ${statuses.length} sent`,
        ];
  const unrouted = record.unrouted?.length ?? 0;
  if (unrouted > 0) {
    pieces.push(`${lines(unrouted)} with no ERP`);
  }
  const conflicts = record.conflicts?.length ?? 0;
  if (conflicts > 0) {
    pieces.push(`${lines(conflicts)} claimed twice`);
  }
  return pieces.join(", ");
}

export function promiseWords(promises) {
  if (!Array.isArray(promises) || promises.length === 0) {
    return null;
  }
  const known = promises.filter((p) => !p.unknown);
  const now = known.filter((p) => p.canPromiseNow);
  const later = known.filter((p) => !p.canPromiseNow);
  const pieces = [
    `${now.length} of ${known.length} ${known.length === 1 ? "line ships" : "lines ship"} now`,
  ];
  if (later.length > 0) {
    pieces.push(
      later
        .map(
          (p) =>
            `${p.sku} by ${p.promiseDate ?? "a date the ERP did not give"}`,
        )
        .join(", "),
    );
  }
  const unknown = promises.length - known.length;
  if (unknown > 0) {
    pieces.push(`${lines(unknown)} the ERP does not have`);
  }
  return pieces.join("; ");
}

export function partRows(record, erps) {
  return Object.entries(record?.parts ?? {}).map(([erpId, part]) => ({
    canResend: RESENDABLE.includes(part.status),
    erpId,
    erpName: erps.find((e) => e.id === erpId)?.name ?? erpId,
    erpNumber: part.erpNumber ?? null,
    promised: promiseWords(part.promises),
    skus: part.skus ?? [],
    status: part.status,
    waitsFor: WAITING.includes(part.status) ? (part.message ?? null) : null,
    warnings: part.warnings ?? [],
  }));
}

function wholeOrderRecord(history, erp) {
  return {
    parts: {
      [erp.id]: {
        ...(history.erpNumber ? { erpNumber: history.erpNumber } : {}),
        message: history.message,
        status: history.outcome,
      },
    },
  };
}

export function orderPartsPage({ record, history, erps }) {
  const routed = Object.keys(record?.parts ?? {}).length > 0;
  const whole = !routed && history && erps.length === 1;
  const shown = whole ? wholeOrderRecord(history, erps[0]) : record;
  const rows = partRows(shown, erps).map((row) =>
    whole ? { ...row, wholeOrder: true } : row,
  );
  return {
    conflicts: record?.conflicts ?? [],
    rows,
    summary: partsSummary(shown),
    unrouted: record?.unrouted ?? [],
  };
}
