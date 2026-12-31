const LOCK_MS = 30_000;
const LOCK_TTL_SECONDS = 60;
const DEFAULT_ATTEMPTS = 10;
const DEFAULT_WAIT_MS = 500;

async function lockHolder(client, key) {
  const res = await client.get(key);
  if (!res?.value) {
    return null;
  }
  try {
    const held = JSON.parse(res.value);
    return held.until > Date.now() ? held : null;
  } catch {
    return null;
  }
}

export async function takeLock(client, key, options = {}) {
  const attempts = options.attempts ?? DEFAULT_ATTEMPTS;
  const wait =
    options.wait ?? (() => new Promise((r) => setTimeout(r, DEFAULT_WAIT_MS)));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each try waits for the holder to finish
    if (!(await lockHolder(client, key))) {
      const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await client.put(
        key,
        JSON.stringify({ token, until: Date.now() + LOCK_MS }),
        {
          ttl: LOCK_TTL_SECONDS,
        },
      );
      const held = await lockHolder(client, key);
      if (held?.token === token) {
        return token;
      }
    }
    await wait();
  }
  return null;
}

export async function releaseLock(client, key, token) {
  const held = await lockHolder(client, key);
  if (held?.token === token) {
    await client.delete(key);
  }
}

export async function withStateLock(client, key, fn, options = {}) {
  const token = await takeLock(client, key, options);
  if (!token) {
    throw new Error(`could not take the lock "${key}"`);
  }
  try {
    return await fn();
  } finally {
    await releaseLock(client, key, token);
  }
}
