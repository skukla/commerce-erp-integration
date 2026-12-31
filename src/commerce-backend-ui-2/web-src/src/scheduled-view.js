import { nextMoment, scheduleWords } from "#lib/schedule";

const RUNS = [
  {
    id: "prices",
    title: "Price publish: each ERP's prices in force into the shared catalogs",
  },
];

function moved(run) {
  return [
    run.written > 0 ? `${run.written} written` : null,
    run.removed > 0 ? `${run.removed} removed` : null,
  ].filter(Boolean);
}

function runWords(run) {
  if (run.error) {
    return `failed: ${run.error}`;
  }
  const checked = run.written + run.removed + run.unchanged;
  const changed = moved(run);
  const words = [
    `${checked} ${checked === 1 ? "price" : "prices"} checked`,
    changed.length > 0 ? changed.join(", ") : "none changed",
  ];
  if (run.failed > 0) {
    words.push(`${run.failed} not published`);
  }
  return words.join(", ");
}

export function scheduledRunRows(runs, when) {
  return RUNS.map((known) => {
    const run = runs.find((r) => r.id === known.id);
    return {
      ...known,
      lastChange: run?.lastChange
        ? `${when(run.lastChange.at)}, ${moved(run.lastChange).join(", ")}`
        : "No change yet",
      lastRun: run?.lastRun
        ? `${when(run.lastRun.at)}, ${runWords(run.lastRun)}`
        : "Has not run yet",
      schedule: run?.schedule ? scheduleWords(run.schedule) : "Not known.",
    };
  });
}

export function nextPublish(now, schedule) {
  return nextMoment(schedule, now);
}

export function nextPublishText(runs, now, when) {
  const prices = runs.find((r) => r.id === "prices");
  const next = prices?.schedule ? nextPublish(now, prices.schedule) : null;
  return next ? when(next.toISOString()) : "not scheduled";
}
