import { paramsForErp } from "#adapters/contract";
import { contractPriceDeps } from "#lib/contract-price-deps";
import { publishErpPrices } from "#lib/contract-prices";
import { erp } from "#lib/erp";
import { erpById, loadErps } from "#lib/erps";
import { ownershipReaders } from "#lib/ownership-readers";

async function publishOne(params, erps, entry, readers) {
  const res = await erp.inForce(paramsForErp(params, entry));
  if (!res.ok) {
    return {
      changes: [],
      failed: [
        {
          erpId: entry.id,
          error: `the ERP's prices in force answered ${res.status}`,
        },
      ],
      removed: 0,
      skipped: [],
      unchanged: 0,
      written: 0,
    };
  }
  return publishErpPrices(
    params,
    entry,
    res.data?.items ?? [],
    contractPriceDeps(params, erps, entry.id, readers),
  );
}

export async function pickErps(params, erpId) {
  const erps = await loadErps(params);
  const targets = erpId ? [erpById(erps, erpId)] : erps;
  if (targets.some((entry) => !entry)) {
    return { problem: `no ERP ${erpId} in the list` };
  }
  return { erps, targets };
}

export async function publishTo(params, erps, targets) {
  const total = {
    changes: [],
    erps: targets.map((e) => e.id),
    failed: [],
    removed: 0,
    skipped: [],
    unchanged: 0,
    written: 0,
  };
  const readers = ownershipReaders();
  for (const entry of targets) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time: one ledger document
    const result = await publishOne(params, erps, entry, readers);
    total.written += result.written;
    total.removed += result.removed;
    total.unchanged += result.unchanged;
    total.changes.push(...result.changes);
    total.skipped.push(...result.skipped);
    total.failed.push(...result.failed);
  }
  return total;
}

export async function publishPrices(params, erpId) {
  const picked = await pickErps(params, erpId);
  return picked.problem
    ? picked
    : publishTo(params, picked.erps, picked.targets);
}

export function describePublish(total) {
  return `prices: wrote ${total.written}, removed ${total.removed}, unchanged ${total.unchanged}, skipped ${total.skipped.length}, failed ${total.failed.length}`;
}
