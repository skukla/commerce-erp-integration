import { isProblem } from "#web/history-view.js";
import { ago, sameDay } from "#web/time-view.js";

const NONE = "–";
const ENDED = /[.!?]$/u;

export const SINGLE_ERP_ID = "erp";

export const PALETTES = Object.freeze({
  bronze: { color: "#8a5a1f", tint: "#f7efe3" },
  indigo: { color: "#3a4da8", tint: "#eaecf8" },
  plum: { color: "#7a3a6b", tint: "#f5eaf2" },
  slate: { color: "#47535f", tint: "#eceef0" },
  teal: { color: "#0f6b68", tint: "#e4f1f0" },
});
const PALETTE_ORDER = ["teal", "indigo", "bronze", "plum", "slate"];

export function listedErps(status) {
  if ((status?.erps?.length ?? 0) > 1) {
    return status.erps;
  }
  const erp = status?.erp ?? {};
  return [
    {
      appearance: erp.appearance,
      counts: erp.counts,
      error: erp.error,
      id: status?.erps?.[0]?.id ?? SINGLE_ERP_ID,
      lastImportAt: erp.lastImportAt,
      lastWipeAt: erp.lastWipeAt,
      name: erp.displayName || status?.erps?.[0]?.name || "the ERP",
      reachable: Boolean(erp.reachable),
    },
  ];
}

export function erpColors(erps) {
  const taken = new Set();
  const chosen = {};
  for (const entry of erps) {
    const own = entry.appearance?.palette;
    if (PALETTES[own] && !taken.has(own)) {
      taken.add(own);
      chosen[entry.id] = { ...PALETTES[own], from: "erp" };
    }
  }
  for (const entry of erps) {
    if (chosen[entry.id]) {
      continue;
    }
    const free =
      PALETTE_ORDER.find((id) => !taken.has(id)) ??
      PALETTE_ORDER[erps.indexOf(entry) % PALETTE_ORDER.length];
    taken.add(free);
    chosen[entry.id] = { ...PALETTES[free], from: "list" };
  }
  return chosen;
}

export function erpStatusLine(entry) {
  if (entry.reachable) {
    return { reachable: true, text: "Connected" };
  }
  if (!entry.error) {
    return { reachable: false, text: "Not reachable" };
  }
  const own = `${entry.name} is `;
  const reason = String(entry.error).startsWith(own)
    ? String(entry.error).slice(own.length)
    : entry.error;
  return {
    reachable: false,
    text: `Not reachable: ${String(reason).trim().replace(ENDED, "")}`,
  };
}

export function erpRow(entry, history, now, options = {}) {
  const last = history.find(
    (record) =>
      record.direction === "from-erp" &&
      (options.onlyErp || (record.erpIds ?? []).includes(entry.id)),
  );
  const waiting = entry.eventsPending;
  return {
    key: entry.id,
    lastUpdate: last ? ago(last.lastAt, now) : "Nothing yet",
    waiting: waiting === undefined ? NONE : String(waiting),
  };
}

export function todayCounts(history, now, timeZone) {
  const today = history.filter((record) =>
    sameDay(record.lastAt, now, timeZone),
  );
  const counted = (test) => today.filter(test).length;
  return {
    commerceSent: counted(
      (r) =>
        r.direction === "to-erp" && r.kind !== "order" && r.outcome === "sent",
    ),
    erpApplied: counted(
      (r) => r.direction === "from-erp" && r.outcome === "applied",
    ),
    notThrough: counted((r) => isProblem(r, now.getTime())),
    ordersSent: counted((r) => r.kind === "order" && r.outcome === "sent"),
  };
}

export function waitingNow(erps) {
  const waiting = erps.filter((erp) => erp.eventsPending > 0);
  return {
    foot: waiting.map((erp) => `${erp.name}: ${erp.eventsPending}`).join(", "),
    total: waiting.reduce((sum, erp) => sum + erp.eventsPending, 0),
  };
}
