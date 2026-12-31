import { ALL_WEBSITES } from "#lib/commerce-tier-prices";
import { ownsSku as structureOwnsSku } from "#lib/structure";
import { ownersOf } from "#router/ownership";

const rowKey = (sku, group, quantity, website) =>
  `${sku}|${group}|${Number(quantity)}|${Number(website)}`;
const entryKey = (e) => rowKey(e.id, e.customerGroup, e.quantity, e.websiteId);
const commerceKey = (r) =>
  rowKey(r.sku, r.customer_group, r.quantity, r.website_id);
const sameValue = (a, b) =>
  Boolean(a && b) &&
  Number(a.price) === Number(b.price) &&
  a.priceType === b.priceType;

export function ownedByErp(params, erps, erpId, readers) {
  if (erps.length === 1) {
    return async () => true;
  }
  const owns = (p, sku, settings) =>
    structureOwnsSku(p, sku, settings, readers);
  return async (sku) => {
    const owners = await ownersOf(params, sku, erps, owns);
    return owners.length === 1 && owners[0] === erpId;
  };
}

function tierValueOf(line) {
  const discount = line.kind === "discount";
  const price = Number(discount ? line.percent : line.price);
  if (!(line.sku && Number.isFinite(price))) {
    return null;
  }
  return { price, priceType: discount ? "discount" : "fixed" };
}

async function wantedRows(lines, group, ownsSku, websiteIdsOf) {
  const wanted = new Map();
  const notOwned = [];
  const unmapped = [];
  for (const line of lines) {
    const value = tierValueOf(line);
    if (!value) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: a few lines, each read once
    if (!(await ownsSku(line.sku))) {
      notOwned.push(line.sku);
      continue;
    }
    const quantity = Math.max(1, Number(line.minQty) || 1);
    const websites = line.salesOrg
      ? await (websiteIdsOf ? websiteIdsOf(line.salesOrg) : [])
      : [ALL_WEBSITES];
    if (websites.length === 0) {
      unmapped.push(`${line.sku} (sales organization ${line.salesOrg})`);
      continue;
    }
    for (const websiteId of websites) {
      wanted.set(rowKey(line.sku, group, quantity, websiteId), {
        after: value,
        quantity,
        sku: line.sku,
        websiteId,
      });
    }
  }
  return { notOwned, unmapped, wanted };
}

async function targetOf(params, customer, deps) {
  const companyId = await deps.commerceCompanyOf(
    customer.partnerId,
    customer.erpId,
  );
  if (!companyId) {
    return {
      skip: `partner ${customer.partnerId} is paired with no Commerce company`,
    };
  }
  const group = await deps.tierPrices.sharedCatalogGroupOf(params, companyId);
  return group.skip ? group : { companyId, customerGroup: group.customerGroup };
}

async function beforesOf(params, rows, deps) {
  const skus = [...new Set(rows.map((r) => r.sku))];
  const current = new Map(
    (await deps.tierPrices.tierPricesOf(params, skus)).map((r) => [
      commerceKey(r),
      { price: Number(r.price), priceType: r.price_type },
    ]),
  );
  return (row) => current.get(row.key) ?? null;
}

async function writeRows(params, rows, target, customer, deps) {
  const commerceRow = (r) => ({
    customer_group: target.customerGroup,
    price: r.after.price,
    price_type: r.after.priceType,
    quantity: r.quantity,
    sku: r.sku,
    website_id: r.websiteId,
  });
  let landed = rows;
  let refusal = null;
  try {
    await deps.tierPrices.writeTierPrices(params, rows.map(commerceRow));
  } catch (error) {
    refusal = error;
    const now = await beforesOf(params, rows, deps);
    landed = rows.filter((r) => sameValue(now(r), r.after));
  }
  for (const r of landed) {
    // biome-ignore lint/performance/noAwaitInLoops: one ledger document, written in turn
    await deps.ledger.recordTierPriceWrite({
      after: r.after,
      before: r.before,
      companyId: target.companyId,
      customerGroup: target.customerGroup,
      erpId: customer.erpId,
      partnerId: customer.partnerId,
      quantity: r.quantity,
      sku: r.sku,
      websiteId: r.websiteId,
    });
  }
  if (refusal) {
    throw refusal;
  }
}

async function removeRows(params, entries, deps) {
  for (const entry of entries) {
    // biome-ignore lint/performance/noAwaitInLoops: one row at a time, then its entry
    await deps.tierPrices.revertTierPrice(params, entry);
    await deps.ledger.forgetTierPrice(entry);
  }
}

function changesOf(written, gone, heldByKey, target, customer) {
  const about = (row, companyId) => ({
    companyId,
    erpId: customer.erpId,
    partnerId: customer.partnerId,
    quantity: row.quantity,
    sku: row.sku,
    websiteId: row.websiteId,
  });
  return [
    ...written.map((r) => ({
      ...about(r, target.companyId),
      from: heldByKey.get(r.key)?.after ?? r.before ?? null,
      to: r.after,
    })),
    ...gone.map((e) => ({
      ...about({ ...e, sku: e.id }, e.companyId),
      from: e.after ?? null,
      to: e.before ?? null,
    })),
  ];
}

export async function applyCustomerPrices(params, customer, deps) {
  const held = await deps.ledger.tierPriceEntries({
    erpId: customer.erpId,
    partnerId: customer.partnerId,
  });
  const lines = Array.isArray(customer.lines) ? customer.lines : [];
  deps.expectSkus?.(lines.map((line) => line.sku));
  const target =
    lines.length > 0 ? await targetOf(params, customer, deps) : { skip: null };
  const { notOwned, unmapped, wanted } = target.skip
    ? { notOwned: [], unmapped: [], wanted: new Map() }
    : await wantedRows(
        lines,
        target.customerGroup,
        deps.ownsSku,
        deps.websiteIdsOf,
      );
  const heldByKey = new Map(held.map((e) => [entryKey(e), e]));
  const rows = [...wanted].map(([key, r]) => ({ ...r, key }));
  const changed = rows.filter(
    (r) => !sameValue(heldByKey.get(r.key)?.after, r.after),
  );
  const fresh = changed.filter((r) => !heldByKey.has(r.key));
  const before = fresh.length > 0 ? await beforesOf(params, fresh, deps) : null;
  const toWrite = changed.map((r) => ({
    ...r,
    before: heldByKey.has(r.key) ? heldByKey.get(r.key).before : before(r),
  }));
  if (toWrite.length > 0) {
    await writeRows(params, toWrite, target, customer, deps);
  }
  const gone = held.filter((e) => !wanted.has(entryKey(e)));
  await removeRows(params, gone, deps);
  return {
    changes: changesOf(toWrite, gone, heldByKey, target, customer),
    ...(notOwned.length > 0 ? { notOwned } : {}),
    removed: gone.length,
    ...(target.skip ? { skipped: target.skip } : {}),
    unchanged: rows.length - changed.length,
    ...(unmapped.length > 0 ? { unmapped } : {}),
    written: toWrite.length,
  };
}

export async function publishErpPrices(params, erp, items, deps) {
  const total = {
    changes: [],
    failed: [],
    removed: 0,
    skipped: [],
    unchanged: 0,
    written: 0,
  };
  const listed = new Set(items.map((i) => i.partnerId));
  deps.expectSkus?.(
    items.flatMap((i) =>
      Array.isArray(i.lines) ? i.lines.map((line) => line.sku) : [],
    ),
  );
  const unlisted = [
    ...new Set(
      (await deps.ledger.tierPriceEntries({ erpId: erp.id }))
        .map((e) => e.partnerId)
        .filter((id) => !listed.has(id)),
    ),
  ].map((partnerId) => ({ lines: [], partnerId }));
  for (const item of [...items, ...unlisted]) {
    const customer = { ...item, erpId: erp.id };
    try {
      // biome-ignore lint/performance/noAwaitInLoops: customers in turn: one ledger document
      const result = await applyCustomerPrices(params, customer, deps);
      total.written += result.written;
      total.removed += result.removed;
      total.unchanged += result.unchanged;
      total.changes.push(...result.changes);
      if (result.skipped) {
        total.skipped.push({
          erpId: erp.id,
          partnerId: item.partnerId,
          reason: result.skipped,
        });
      }
    } catch (error) {
      total.failed.push({
        erpId: erp.id,
        error: error.message,
        partnerId: item.partnerId,
      });
    }
  }
  return total;
}
