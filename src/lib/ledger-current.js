export const stockKey = (sku, source) => `${sku}\n${source}`;

const READ_CURRENT_MS = 10_000;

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

const orEmpty = (promise) => promise.catch(() => new Map());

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

const byCode = (list) =>
  new Map((list ?? []).map((a) => [a.attribute_code, a.value]));

function sameAttributes(wrote, found) {
  const now = byCode(found);
  return [...byCode(wrote)].every(
    ([code, value]) => String(now.get(code) ?? "") === String(value ?? ""),
  );
}

function stillWritten(entry, found) {
  if (entry.field === "customAttributes") {
    return sameAttributes(entry.after, found);
  }
  if (typeof entry.after === "number") {
    return Number(found) === entry.after;
  }
  return String(found) === String(entry.after);
}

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
