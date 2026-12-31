import stateLib from "@adobe/aio-lib-state";

const PREFIX = "history.";
const TTL_SECONDS = 14 * 24 * 60 * 60;
const FAILED = new Set(["held", "dropped", "failed", "refused"]);
const DEFAULT_LIMIT = 100;

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetHistoryClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

export async function updateRecord(key, build, logger) {
  try {
    const client = await state();
    const previous = await client.get(`${PREFIX}${key}`);
    const before = previous?.value ? JSON.parse(previous.value) : undefined;
    const entry = build(before, new Date().toISOString());
    await client.put(`${PREFIX}${key}`, JSON.stringify(entry), {
      ttl: TTL_SECONDS,
    });
  } catch (error) {
    logger?.warn(`history: ${key} not recorded: ${error.message}`);
  }
}

export async function recordCommerceChange(kind, value, result, options = {}) {
  if (result.outcome === "skipped") {
    return;
  }
  const ref = String(
    value?.increment_id ?? value?.entity_id ?? value?.order_id ?? "",
  );
  if (!ref) {
    return;
  }
  await updateRecord(
    `commerce.${kind}.${ref}`,
    (before, now) => ({
      attempts: (before?.attempts ?? 0) + 1,
      direction: "to-erp",
      firstAt: before?.firstAt ?? now,
      kind,
      lastAt: now,
      message: result.message,
      outcome: result.outcome,
      ref,
      ...(result.erpIds ? { erpIds: result.erpIds } : {}),
      ...(result.orderRef ? { orderRef: String(result.orderRef) } : {}),
    }),
    options,
  );
}

export async function recordProductChange(kind, sku, result, logger) {
  const { erpIds, message, outcome = "done", sent, stock } = result;
  await updateRecord(
    `commerce.${kind}.${Buffer.from(sku, "utf8").toString("hex")}`,
    (before, now) => ({
      ...tries(before, now),
      direction: kind === "product-deleted" ? "commerce" : "to-erp",
      kind,
      lastAt: now,
      message,
      outcome,
      ref: sku,
      ...(erpIds ? { erpIds } : {}),
      ...(sent ? { sent } : {}),
      ...(stock ? { stock } : {}),
    }),
    logger,
  );
}

export async function recordCompanySave(companyId, result, logger) {
  const { customers, erpIds, message, name, outcome } = result;
  await updateRecord(
    `commerce.company-saved.${companyId}`,
    (before, now) => ({
      ...tries(before, now),
      company: { id: companyId, ...(name ? { name } : {}) },
      direction: "to-erp",
      erpIds,
      kind: "company-saved",
      lastAt: now,
      message,
      outcome,
      ref: String(companyId),
      ...(customers?.length ? { customers } : {}),
    }),
    logger,
  );
}

function tries(before, now) {
  return before && FAILED.has(before.outcome)
    ? { attempts: before.attempts + 1, firstAt: before.firstAt }
    : { attempts: 1, firstAt: now };
}

export async function recordOrderOutcome(order, result, options = {}) {
  if (result.outcome === "skipped" || !order?.increment_id) {
    return;
  }
  await updateRecord(
    `order.${order.increment_id}`,
    (before, now) => ({
      attempts: (before?.attempts ?? 0) + (options.progress ? 0 : 1),
      direction: "to-erp",
      firstAt: before?.firstAt ?? now,
      kind: "order",
      lastAt: now,
      message: result.message,
      outcome: result.outcome,
      ref: String(order.increment_id),
      ...(result.erpNumber || before?.erpNumber
        ? { erpNumber: result.erpNumber ?? before.erpNumber }
        : {}),
      ...(options.retriedBy ? { retriedBy: options.retriedBy } : {}),
    }),
    options.logger,
  );
}

const MAX_PUBLISH_CHANGES = 200;

export async function recordPricePublish(total, by, logger) {
  const changes = total.changes ?? [];
  const failed = total.failed ?? [];
  const changed = total.written + total.removed > 0;
  if (!changed && failed.length === 0) {
    await forgetRecord("prices.failing", logger);
    return;
  }
  const at = new Date().toISOString();
  const key = changed ? `prices.${Date.parse(at)}` : "prices.failing";
  await updateRecord(
    key,
    (before, now) => ({
      ...(changed ? { attempts: 1, firstAt: now } : tries(before, now)),
      by,
      changes: changes.slice(0, MAX_PUBLISH_CHANGES),
      direction: "from-erp",
      erpIds: total.erps,
      failed,
      kind: "price-publish",
      lastAt: now,
      message: `Prices published: wrote ${total.written}, removed ${total.removed}, unchanged ${total.unchanged}, skipped ${total.skipped.length}, failed ${failed.length}`,
      moreChanges: Math.max(0, changes.length - MAX_PUBLISH_CHANGES),
      outcome: failed.length > 0 ? "failed" : "applied",
      ref: key.slice("prices.".length),
      removed: total.removed,
      skipped: total.skipped,
      unchanged: total.unchanged,
      written: total.written,
    }),
    logger,
  );
  if (changed && failed.length === 0) {
    await forgetRecord("prices.failing", logger);
  }
}

async function forgetRecord(key, logger) {
  try {
    await (await state()).delete(`${PREFIX}${key}`);
  } catch (error) {
    logger?.warn(`history: ${key} not removed: ${error.message}`);
  }
}

export async function clearHistory() {
  const client = await state();
  const keys = [];
  for await (const page of client.list({ match: `${PREFIX}*` })) {
    keys.push(...page.keys);
  }
  for (const key of keys) {
    // biome-ignore lint/performance/noAwaitInLoops: one delete per record, few records
    await client.delete(key);
  }
  return keys.length;
}

export async function recordReset(message, logger) {
  const now = new Date().toISOString();
  await updateRecord(
    `reset.${Date.parse(now)}`,
    () => ({
      attempts: 1,
      direction: "reset",
      firstAt: now,
      kind: "reset",
      lastAt: now,
      message,
      outcome: "done",
      ref: now.slice(0, 10),
    }),
    logger,
  );
}

export async function readRecord(key) {
  const found = await (await state()).get(`${PREFIX}${key}`);
  return found?.value ? JSON.parse(found.value) : undefined;
}

export async function readHistory(filter = {}) {
  const client = await state();
  const keys = [];
  for await (const page of client.list({ match: `${PREFIX}*` })) {
    keys.push(...page.keys);
  }
  const entries = [];
  for (const key of keys) {
    // biome-ignore lint/performance/noAwaitInLoops: one read per record, few records
    const found = await client.get(key);
    if (found?.value) {
      entries.push(JSON.parse(found.value));
    }
  }
  return entries
    .filter((e) => !filter.failedOnly || FAILED.has(e.outcome))
    .filter((e) => filter.ref === undefined || e.ref === String(filter.ref))
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt))
    .slice(0, filter.limit ?? DEFAULT_LIMIT);
}
