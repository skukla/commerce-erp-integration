import stateLib from "@adobe/aio-lib-state";

import { SINGLE_ERP_ID } from "#lib/erps";
import { editOf, withinReadLimit } from "#lib/ledger-current";

const KEY = "erp-company-ledger";
const TTL_SECONDS = 365 * 24 * 60 * 60;

let statePromise;
function state() {
  if (!statePromise) {
    statePromise = stateLib.init();
  }
  return statePromise;
}

export function resetLedgerClient(client) {
  statePromise = client ? Promise.resolve(client) : undefined;
}

export async function readLedger() {
  const res = await (await state()).get(KEY);
  if (!res?.value) {
    return [];
  }
  try {
    return JSON.parse(res.value);
  } catch {
    return [];
  }
}

async function writeLedger(entries) {
  await (await state()).put(KEY, JSON.stringify(entries), { ttl: TTL_SECONDS });
}

function asEntry(entry) {
  return entry.kind
    ? entry
    : { ...entry, id: entry.companyId, kind: "company" };
}

function stamp(entry, erpId) {
  if (erpId === undefined) {
    return;
  }
  if (entry.kind === "company") {
    entry.erpIds = [...new Set([...(entry.erpIds ?? []), erpId])];
  } else {
    entry.erpId = erpId;
  }
}

async function recordWrite({
  kind,
  id,
  field,
  before,
  after,
  erpId,
  extra = {},
}) {
  const entries = (await readLedger()).map(asEntry);
  let entry = entries.find(
    (e) =>
      e.kind === kind &&
      e.id === String(id) &&
      e.field === field &&
      e.source === extra.source,
  );
  if (entry) {
    entry.after = after;
    entry.at = new Date().toISOString();
  } else {
    entry = {
      after,
      at: new Date().toISOString(),
      before,
      field,
      id: String(id),
      kind,
      ...extra,
    };
    entries.push(entry);
  }
  stamp(entry, erpId);
  await writeLedger(entries);
  return entries;
}

export function recordCompanyWrite({
  companyId,
  field,
  before,
  after,
  erpId,
  extra = {},
}) {
  return recordWrite({
    after,
    before,
    erpId,
    extra,
    field,
    id: companyId,
    kind: "company",
  });
}

export function recordProductWrite({
  sku,
  field,
  before,
  after,
  erpId,
  extra = {},
}) {
  return recordWrite({
    after,
    before,
    erpId,
    extra,
    field,
    id: sku,
    kind: "product",
  });
}

export function recordPaymentWrite({
  erpId,
  paymentNumber,
  incrementId,
  companyId,
  creditId,
  amount,
  currency,
}) {
  return recordWrite({
    after: amount,
    before: null,
    erpId,
    extra: {
      companyId: String(companyId),
      creditId,
      currency,
      incrementId: String(incrementId),
      paymentNumber: String(paymentNumber),
    },
    field: "balance",
    id: `${erpId}/${paymentNumber}`,
    kind: "payment",
  });
}

const sameTierRow = (a, b) =>
  a.kind === "tierPrice" &&
  a.id === String(b.sku ?? b.id) &&
  a.customerGroup === b.customerGroup &&
  Number(a.quantity) === Number(b.quantity) &&
  Number(a.websiteId) === Number(b.websiteId);

export async function recordTierPriceWrite({ sku, before, after, ...row }) {
  const entries = (await readLedger()).map(asEntry);
  const existing = entries.find((e) => sameTierRow(e, { ...row, sku }));
  if (existing) {
    Object.assign(existing, row, { after, at: new Date().toISOString() });
  } else {
    entries.push({
      ...row,
      after,
      at: new Date().toISOString(),
      before,
      field: "tierPrice",
      id: String(sku),
      kind: "tierPrice",
    });
  }
  await writeLedger(entries);
}

export async function tierPriceEntries({ erpId, partnerId }) {
  return (await readLedger())
    .map(asEntry)
    .filter(
      (e) =>
        e.kind === "tierPrice" &&
        e.erpId === erpId &&
        (partnerId === undefined || e.partnerId === partnerId),
    );
}

export async function forgetTierPrice(entry) {
  const entries = (await readLedger()).map(asEntry);
  await writeLedger(entries.filter((e) => !sameTierRow(e, entry)));
}

export async function clearLedger() {
  await (await state()).delete(KEY);
}

function revertOne(entry, writers) {
  if (entry.kind === "tierPrice") {
    return writers.tierPrice(entry);
  }
  if (entry.kind === "payment") {
    return writers.payment(entry);
  }
  if (entry.kind === "product") {
    if (entry.field === "stock") {
      return writers.stock(entry.id, entry.source, entry.before);
    }
    return entry.field === "name"
      ? writers.name(entry.id, entry.before)
      : writers.price(entry.id, entry.before);
  }
  if (entry.field === "customAttributes") {
    return writers.customAttributes(entry.id, entry.before);
  }
  return entry.field === "creditLimit"
    ? writers.creditLimit(entry.id, entry.creditId, entry.before)
    : writers.status(entry.id, entry.before);
}

export function erpsOfEntry(entry) {
  if (entry.erpIds?.length > 0) {
    return entry.erpIds;
  }
  return [entry.erpId ?? SINGLE_ERP_ID];
}

export function isSharedCredit(entry) {
  return (
    entry.kind === "company" &&
    (entry.field === "customAttributes" || entry.field === "creditLimit")
  );
}

function revertedBy(erpId) {
  return (entry) =>
    erpId === undefined ||
    (!isSharedCredit(entry) && erpsOfEntry(entry).includes(erpId));
}

function keep(entries) {
  return entries.length === 0 ? clearLedger() : writeLedger(entries);
}

export async function revertLedger(writers, erpId, { readCurrent } = {}) {
  const entries = (await readLedger()).map(asEntry);
  const selected = revertedBy(erpId);
  const current = await readCurrentSafely(
    readCurrent,
    entries.filter(selected),
  );
  const editedSince = [];
  const failed = [];
  const stays = new Set();
  let reverted = 0;
  const revertInOrder = async (group) => {
    for (const entry of group) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one record's writes, in the order written
        await revertOne(entry, writers);
        reverted += 1;
        const edit = editOf(entry, current);
        if (edit) {
          editedSince.push(edit);
        }
      } catch (error) {
        failed.push({ error: error.message, field: entry.field, id: entry.id });
        stays.add(entry);
      }
    }
  };
  await inParallel(
    byRecord(entries.filter(selected)),
    REVERT_AT_ONCE,
    revertInOrder,
  );
  await keep(entries.filter((e) => !selected(e) || stays.has(e)));
  return { editedSince, failed, reverted };
}

function readCurrentSafely(readCurrent, entries) {
  if (!readCurrent || entries.length === 0) {
    return Promise.resolve(new Map());
  }
  return withinReadLimit(() => readCurrent(entries));
}

const REVERT_AT_ONCE = 6;

function byRecord(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.id}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups.values()];
}

async function inParallel(items, limit, work) {
  const queue = [...items];
  const worker = async () => {
    while (queue.length > 0) {
      // biome-ignore lint/performance/noAwaitInLoops: each worker takes one item at a time
      await work(queue.shift());
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

export async function forgetCompanyErp(
  companyId,
  erpId,
  { restored, kept, limit },
) {
  const entries = (await readLedger()).map(asEntry);
  const written = { creditLimit: limit, customAttributes: kept };
  const next = entries.flatMap((e) => {
    if (!isSharedCredit(e) || e.id !== String(companyId)) {
      return [e];
    }
    if (restored) {
      return [];
    }
    const after = written[e.field] ?? e.after;
    return [
      { ...e, after, erpIds: erpsOfEntry(e).filter((id) => id !== erpId) },
    ];
  });
  await keep(next);
}
