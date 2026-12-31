import { paramsForErp } from "#adapters/contract";
import { erp } from "#lib/erp";

const DISCONTINUED = "discontinued";
const SELLABLE = "sellable";
const NOT_FOUND = 404;

function refusal(patched) {
  const detail =
    patched.data?.errorMessage ?? patched.data?.error ?? "no detail";
  return `${patched.status}: ${detail}`;
}

async function setSalesStatus(to, entry, sku, change, logger) {
  try {
    const held = await erp.product(to, sku);
    if (held.status === NOT_FOUND) {
      return false;
    }
    if (!held.ok) {
      logger?.warn(
        `${entry.name}: products/${sku} answered ${held.status}; not ${change.verb} there`,
      );
      return false;
    }
    if (held.data?.type === "configurable" || !change.from(held.data ?? {})) {
      return false;
    }
    const patched = await erp.patchProduct(to, sku, { salesStatus: change.to });
    if (patched.ok) {
      return true;
    }
    logger?.warn(
      `${entry.name}: ${sku} could not be ${change.verb} (${refusal(patched)})`,
    );
  } catch (error) {
    logger?.warn(
      `${entry.name}: ${sku} could not be ${change.verb} (${error.message})`,
    );
  }
  return false;
}

const DISCONTINUE = {
  from: (held) => held.salesStatus !== DISCONTINUED,
  to: DISCONTINUED,
  verb: "discontinued",
};

const RESTORE = {
  from: (held) => held.salesStatus === DISCONTINUED,
  to: SELLABLE,
  verb: "restored",
};

export async function discontinueElsewhere(params, sku, ownerId, erps, logger) {
  if (erps.length <= 1) {
    return [];
  }
  const done = [];
  for (const entry of erps.filter((e) => e.id !== ownerId)) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, a handful of them
    const changed = await setSalesStatus(
      paramsForErp(params, entry),
      entry,
      sku,
      DISCONTINUE,
      logger,
    );
    if (changed) {
      done.push(entry.id);
    }
  }
  return done;
}

export async function restoreAtOwner(params, sku, ownerId, erps, logger) {
  const owner =
    erps.length > 1 ? erps.find((e) => e.id === ownerId) : undefined;
  if (!owner) {
    return [];
  }
  const changed = await setSalesStatus(
    paramsForErp(params, owner),
    owner,
    sku,
    RESTORE,
    logger,
  );
  return changed ? [owner.id] : [];
}
