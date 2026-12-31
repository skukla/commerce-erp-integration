import stateLib from "@adobe/aio-lib-state";

import { SCHEDULED_JOBS } from "#lib/schedule";
import { releaseLock, takeLock } from "#lib/state-lock";

const PREFIX = "scheduled.";
const TTL_SECONDS = 30 * 24 * 60 * 60;
const RUNS = SCHEDULED_JOBS;
const ONE_TRY = Object.freeze({ attempts: 1, wait: () => Promise.resolve() });

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetScheduledRunsClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

function stateAvailable() {
  return Boolean(statePromise) || Boolean(process.env.__OW_NAMESPACE);
}

function figuresOf(result, at) {
  if (result.error) {
    return { at, error: String(result.error) };
  }
  return {
    at,
    failed: result.failed?.length ?? 0,
    removed: result.removed ?? 0,
    unchanged: result.unchanged ?? 0,
    written: result.written ?? 0,
  };
}

export async function recordScheduledRun(
  id,
  result,
  at = new Date().toISOString(),
) {
  if (!stateAvailable()) {
    return;
  }
  try {
    const client = await state();
    const before = await client.get(`${PREFIX}${id}`);
    const previous = before?.value ? JSON.parse(before.value) : {};
    const lastRun = figuresOf(result, at);
    const changed = lastRun.written + lastRun.removed > 0;
    const record = {
      id,
      lastChange: changed ? lastRun : (previous.lastChange ?? null),
      ...(previous.lastMoment ? { lastMoment: previous.lastMoment } : {}),
      lastRun,
    };
    await client.put(`${PREFIX}${id}`, JSON.stringify(record), {
      ttl: TTL_SECONDS,
    });
  } catch {
  }
}

export async function claimDueMoment(id, dueFor) {
  if (!stateAvailable()) {
    return dueFor(undefined);
  }
  const client = await state();
  const lockKey = `${PREFIX}${id}.lock`;
  const token = await takeLock(client, lockKey, ONE_TRY);
  if (!token) {
    return null;
  }
  try {
    const found = await client.get(`${PREFIX}${id}`);
    const record = found?.value ? JSON.parse(found.value) : { id };
    const moment = dueFor(record.lastMoment ?? record.lastRun?.at);
    if (!moment) {
      return null;
    }
    const claimed = { ...record, id, lastMoment: moment.toISOString() };
    await client.put(`${PREFIX}${id}`, JSON.stringify(claimed), {
      ttl: TTL_SECONDS,
    });
    return moment;
  } finally {
    await releaseLock(client, lockKey, token);
  }
}

export async function clearScheduledRuns() {
  if (!stateAvailable()) {
    return 0;
  }
  const client = await state();
  let cleared = 0;
  for (const id of RUNS) {
    // biome-ignore lint/performance/noAwaitInLoops: one run, few runs
    const found = await client.get(`${PREFIX}${id}`);
    if (!found?.value) {
      continue;
    }
    const record = JSON.parse(found.value);
    const lastMoment = record.lastMoment ?? record.lastRun?.at;
    if (lastMoment) {
      await client.put(`${PREFIX}${id}`, JSON.stringify({ id, lastMoment }), {
        ttl: TTL_SECONDS,
      });
    } else {
      await client.delete(`${PREFIX}${id}`);
    }
    cleared += 1;
  }
  return cleared;
}

export async function readScheduledRuns() {
  if (!stateAvailable()) {
    return [];
  }
  const client = await state();
  const found = await Promise.all(
    RUNS.map((id) => client.get(`${PREFIX}${id}`)),
  );
  return found.filter((res) => res?.value).map((res) => JSON.parse(res.value));
}
