/*
 * What Commerce holds NOW for the values the ERP wrote, read just before detach puts them back,
 * and whether each is still what the ERP wrote (AB-83, owner 2026-10-27).
 *
 * Detach puts everything back regardless: the ERP is transient and owns the fields it writes
 * while connected (owner, 2026-09-23). The comparison only names what had been edited in the
 * Admin since, so a reset does not take an SC's edit away without saying so.
 *
 * Read in bulk, once, because detach answers within 60 seconds or not at all (lib/ledger.js
 * REVERT_AT_ONCE): one products search and one source-items search per hundred SKUs, and two
 * reads per company. A value that cannot be read is left out, never guessed: it is then not
 * compared, and not reported. Tier prices and payments are not read: a tier price row is put
 * back by its own module, and a payment is a move of a balance, not a value an SC edits.
 */

/** The key a stock entry's quantity is found under: one SKU at one source. */
export const stockKey = (sku, source) => `${sku}\n${source}`;

/**
 * The longest the check of what was edited since may take before detach goes ahead without it:
 * a fraction of detach's 60 seconds (lib/ledger.js REVERT_AT_ONCE), the rest being the writes.
 */
const READ_CURRENT_MS = 10_000;

/**
 * Run a read of what Commerce holds now, giving up after READ_CURRENT_MS. The check is a report
 * and must never stop detach or spend the time it needs: a read that fails or runs out of time
 * answers an empty map, and nothing is then compared.
 * @param {() => Promise<Map>} read the read
 * @returns {Promise<Map>}
 */
export async function withinReadLimit(read) {
  let timer;
  const outOfTime = new Promise((resolve) => {
    timer = setTimeout(() => resolve(new Map()), READ_CURRENT_MS);
  });
  try {
    return await Promise.race([read(), outOfTime]);
  } catch {
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}

/** One company's current fields, each absent when its read failed. */
async function companyNow(params, id, reads) {
  const [company, credit] = await Promise.allSettled([
    reads.getCompany(params, id),
    reads.getCompanyCredit(params, id),
  ]);
  const now = {};
  if (company.status === "fulfilled" && company.value) {
    now.status = company.value.status;
    now.customAttributes = company.value.custom_attributes ?? [];
  }
  if (credit.status === "fulfilled" && credit.value) {
    now.creditLimit = credit.value.credit_limit;
  }
  return now;
}

/** A read that failed answers an empty map: nothing from it is compared. */
const orEmpty = (promise) => promise.catch(() => new Map());

/**
 * What Commerce holds now for each entry a revert is about to put back.
 * @param {object} params action params (Commerce credentials)
 * @param {object[]} entries the ledger entries (lib/ledger.js)
 * @param {object} reads `{ productsNow(params, skus): Map<sku, {name, price}>,
 *   quantitiesNow(params, skus): Map<stockKey, number>, getCompany, getCompanyCredit }`
 * @returns {Promise<Map<object, unknown>>} entry → its current value; an entry not read is absent
 */
export async function currentValues(params, entries, reads) {
  const products = entries.filter((e) => e.kind === "product");
  const skusOf = (list) => [...new Set(list.map((e) => e.id))];
  const priced = products.filter((e) => e.field !== "stock");
  const stocked = products.filter((e) => e.field === "stock");
  const companyIds = [
    ...new Set(entries.filter((e) => e.kind === "company").map((e) => e.id)),
  ];
  const [items, quantities, companies] = await Promise.all([
    priced.length ? orEmpty(reads.productsNow(params, skusOf(priced))) : null,
    stocked.length
      ? orEmpty(reads.quantitiesNow(params, skusOf(stocked)))
      : null,
    Promise.all(companyIds.map((id) => companyNow(params, id, reads))),
  ]);
  const companyById = new Map(companyIds.map((id, i) => [id, companies[i]]));
  const found = new Map();
  for (const entry of entries) {
    const value = currentOf(entry, { companyById, items, quantities });
    if (value !== undefined) {
      found.set(entry, value);
    }
  }
  return found;
}

/** The current value of one entry from what was read, or undefined. */
function currentOf(entry, { companyById, items, quantities }) {
  if (entry.kind === "company") {
    return companyById.get(entry.id)?.[entry.field];
  }
  if (entry.kind !== "product") {
    return;
  }
  if (entry.field === "stock") {
    return quantities?.get(stockKey(entry.id, entry.source));
  }
  return items?.get(entry.id)?.[entry.field];
}

/** The values of the attributes in a custom_attributes list, by code. */
const byCode = (list) =>
  new Map((list ?? []).map((a) => [a.attribute_code, a.value]));

/** Whether every credit attribute the ERP wrote still holds its value; others may be added. */
function sameAttributes(wrote, found) {
  const now = byCode(found);
  return [...byCode(wrote)].every(
    ([code, value]) => String(now.get(code) ?? "") === String(value ?? ""),
  );
}

/** Whether Commerce still holds what the entry says the ERP wrote. */
function stillWritten(entry, found) {
  if (entry.field === "customAttributes") {
    return sameAttributes(entry.after, found);
  }
  if (typeof entry.after === "number") {
    return Number(found) === entry.after;
  }
  return String(found) === String(entry.after);
}

/**
 * The report line for an entry Commerce no longer holds as the ERP wrote it, or null.
 * @param {object} entry a ledger entry
 * @param {Map<object, unknown>} current what {@link currentValues} read
 * @returns {{kind, id, field, source?, wrote, found} | null}
 */
export function editOf(entry, current) {
  if (!current.has(entry)) {
    return null;
  }
  const found = current.get(entry);
  if (found === undefined || stillWritten(entry, found)) {
    return null;
  }
  return {
    field: entry.field,
    found,
    id: entry.id,
    kind: entry.kind,
    ...(entry.source === undefined ? {} : { source: entry.source }),
    wrote: entry.after,
  };
}
