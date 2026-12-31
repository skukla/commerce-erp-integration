import { attributeCode, heldLimit, withoutErp } from "#lib/erp-credit";
import { editOf, withinReadLimit } from "#lib/ledger-current";

function writtenBy(ledger, entry, erpId) {
  if (ledger.erpsOfEntry(entry).includes(erpId)) {
    return true;
  }
  const code = attributeCode(erpId, "credit_limit");
  return (
    Array.isArray(entry.after) &&
    entry.after.some((a) => a.attribute_code === code)
  );
}

async function companiesOf(ledger, erpId) {
  const shared = (await ledger.readLedger()).filter((e) =>
    ledger.isSharedCredit(e),
  );
  const ids = new Set(
    shared.filter((e) => writtenBy(ledger, e, erpId)).map((e) => e.id),
  );
  return [...ids].map((id) => ({
    attributes: shared.find(
      (e) => e.id === id && e.field === "customAttributes",
    ),
    credit: shared.find((e) => e.id === id && e.field === "creditLimit"),
    id,
  }));
}

function creditLimitsNow(params, companies, current) {
  if (!current) {
    return Promise.resolve(new Map());
  }
  return withinReadLimit(async () => {
    const limits = await Promise.all(
      companies.map((company) =>
        current.getCompanyCredit(params, company.id).then(
          (credit) => credit?.credit_limit,
          () => undefined,
        ),
      ),
    );
    return new Map(companies.map((company, i) => [company.id, limits[i]]));
  });
}

function creditEditsOf(company, erpId, now, deps) {
  if (!deps.current) {
    return [];
  }
  const checks = [];
  if (Array.isArray(company.attributes?.after)) {
    const others = new Set(
      withoutErp(company.attributes.after, erpId).map((a) => a.attribute_code),
    );
    const isOwn = (a) => !others.has(a.attribute_code);
    const own = company.attributes.after.filter(isOwn);
    const ownCodes = new Set(own.map((a) => a.attribute_code));
    checks.push([
      { ...company.attributes, after: own },
      now.attributes.filter((a) => ownCodes.has(a.attribute_code)),
    ]);
  }
  if (company.credit) {
    checks.push([company.credit, now.limit]);
  }
  return checks
    .map(([entry, value]) => editOf(entry, new Map([[entry, value]])))
    .filter(Boolean);
}

async function undoCompany(params, company, erpId, deps, limitNow) {
  const { commerce, ledger } = deps;
  const found = await commerce.getCompany(params, company.id);
  const current = found?.custom_attributes ?? [];
  const edits = creditEditsOf(
    company,
    erpId,
    { attributes: current, limit: limitNow },
    deps,
  );
  const kept = withoutErp(current, erpId);
  if (kept.length !== current.length) {
    await commerce.setCompanyCustomAttributes(params, company.id, kept);
  }
  const others = (deps.erps ?? []).filter((entry) => entry.id !== erpId);
  const limit = heldLimit(kept, others);
  if (company.credit) {
    const { before, creditId } = company.credit;
    await commerce.setCompanyCreditLimit(
      params,
      creditId,
      company.id,
      limit ?? before,
    );
  }
  await ledger.forgetCompanyErp(company.id, erpId, {
    kept: company.attributes
      ? withoutErp(company.attributes.after ?? [], erpId)
      : undefined,
    limit,
    restored: limit === null,
  });
  return edits;
}

async function undoCompanies(params, erpId, deps) {
  const editedSince = [];
  const failed = [];
  let reverted = 0;
  const companies = await companiesOf(deps.ledger, erpId);
  const limits = await creditLimitsNow(params, companies, deps.current);
  for (const company of companies) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one ledger document, in order
      const edits = await undoCompany(
        params,
        company,
        erpId,
        deps,
        limits.get(company.id),
      );
      editedSince.push(...edits);
      reverted += 1;
    } catch (error) {
      failed.push({ error: error.message, field: "credit", id: company.id });
    }
  }
  return { editedSince, failed, reverted };
}

export async function revertErp(params, erpId, writers, deps, options) {
  const own = await deps.ledger.revertLedger(writers, erpId, options);
  const companies = await undoCompanies(params, erpId, deps);
  return {
    editedSince: [...(own.editedSince ?? []), ...companies.editedSince],
    failed: [...own.failed, ...companies.failed],
    reverted: own.reverted + companies.reverted,
  };
}
