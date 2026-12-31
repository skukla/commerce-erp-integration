import { SINGLE_ERP_ID } from "#lib/erps";

const COMPANY_KINDS = new Set(["block", "contract", "credit"]);

function once(cache, key, read) {
  if (!cache.has(key)) {
    cache.set(
      key,
      read().catch(() => null),
    );
  }
  return cache.get(key);
}

export function nameCompanies(entries, { companyOf, nameOf }) {
  const pairs = new Map();
  const names = new Map();
  const idOf = (data) => {
    if (data.companyId !== undefined && data.companyId !== null) {
      return Promise.resolve(String(data.companyId));
    }
    if (!data.partnerId) {
      return Promise.resolve(null);
    }
    const erpId = data.erpId ?? SINGLE_ERP_ID;
    const partnerId = String(data.partnerId);
    return once(pairs, `${erpId}|${partnerId}`, () =>
      companyOf(partnerId, erpId),
    );
  };
  const namesOf = async (entry) => {
    const ids = [
      ...new Set((entry.changes ?? []).map((c) => String(c.companyId))),
    ].filter((id) => id !== "undefined");
    const named = await Promise.all(
      ids.map(async (id) => [id, await once(names, id, () => nameOf(id))]),
    );
    return {
      ...entry,
      companies: Object.fromEntries(named.filter(([, n]) => n)),
    };
  };
  return Promise.all(
    entries.map(async (entry) => {
      if (entry.kind === "price-publish") {
        return namesOf(entry);
      }
      if (!(entry.direction === "from-erp" && COMPANY_KINDS.has(entry.kind))) {
        return entry;
      }
      const id = await idOf(entry.event?.data ?? {});
      if (!id) {
        return entry;
      }
      const name = await once(names, id, () => nameOf(id));
      return { ...entry, company: name ? { id, name } : { id } };
    }),
  );
}
