import stateLib from "@adobe/aio-lib-state";

const KINDS = ["close-orders", "detach", "prices"];
const TTL_SECONDS = 24 * 60 * 60;
const RUN_ID = /^[A-Za-z0-9_-]{8,64}$/u;

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetRunsClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

export function runKey(kind, run) {
  if (!KINDS.includes(kind)) {
    throw new Error(
      `${kind} is not a kind of run; the kinds are ${KINDS.join(", ")}`,
    );
  }
  return `${kind}-run-${run}`;
}

export function runProblem(run) {
  return RUN_ID.test(String(run))
    ? null
    : "run is an id of 8 to 64 letters, digits, hyphens and underscores";
}

async function write(kind, record) {
  const client = await state();
  await client.put(runKey(kind, record.run), JSON.stringify(record), {
    ttl: TTL_SECONDS,
  });
}

async function writeOutcome(kind, record) {
  try {
    await write(kind, record);
  } catch {
  }
}

export async function trackRun(
  kind,
  run,
  work,
  now = () => new Date().toISOString(),
) {
  const started = { run, startedAt: now() };
  await write(kind, { ...started, status: "running" });
  let result;
  try {
    result = await work();
  } catch (error) {
    await writeOutcome(kind, {
      ...started,
      error: error.message,
      finishedAt: now(),
      status: "failed",
    });
    throw error;
  }
  await writeOutcome(kind, {
    ...started,
    finishedAt: now(),
    result,
    status: "done",
  });
  return result;
}

export async function readRun(kind, run) {
  const found = await (await state()).get(runKey(kind, run));
  return found?.value ? JSON.parse(found.value) : null;
}
