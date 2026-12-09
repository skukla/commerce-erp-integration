/*
 * Undo ONE ERP's writes on Commerce (AB-16c), leaving the other ERPs'. Products, tier prices
 * and the company status an older version wrote are that ERP's alone, so the ledger puts them
 * back from `before` (lib/ledger.js revertLedger). A company's credit is shared: every ERP's
 * limit, exposure and available credit live in one attribute set, and Commerce's credit limit is
 * their total (lib/erp-credit.js). Restoring `before` there would erase the other ERPs' credit,
 * so the ERP's own attributes come off the set as Commerce holds it now, and the limit becomes
 * what the remaining ERPs hold, or the ledgered `before` when none holds any.
 */
import { attributeCode, heldLimit, withoutErp } from "#lib/erp-credit";
import { editOf, withinReadLimit } from "#lib/ledger-current";

/**
 * Whether a shared credit entry is the ERP's: it names the ERP, or (written before entries
 * named their ERP) the set it wrote carries the ERP's credit limit.
 */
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

/** The companies whose credit the ERP wrote, each with its ledgered credit limit entry. */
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

/**
 * Every company's credit limit now, read together and given up on after the read limit
 * (lib/ledger-current.js withinReadLimit), so the check cannot spend detach's 60 seconds. A
 * limit not read is absent, and not compared. Nothing is read without readers (`current`).
 * @returns {Promise<Map<string, unknown>>} company id → credit limit
 */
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

/**
 * What the SC changed in the ERP's share of one company's credit since the ERP wrote it (AB-83):
 * the ERP's own attributes and the credit limit, compared with what the ledger says was written.
 * Nothing is compared when detach was given no readers (lib/detach.js `current`).
 */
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
    // Only the ERP's own attributes, written and found: the rest of the set is not its concern.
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

/**
 * Take one ERP's credit off one company, then drop it from the company's entries.
 * @param {unknown} limitNow the company's credit limit now (creditLimitsNow), or undefined
 * @returns {Promise<object[]>} what the SC had edited in that credit since (see creditEditsOf)
 */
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
  // The entries kept for the other ERPs now hold what the ERPs wrote less this one, and the limit
  // this undo wrote, so a later reset neither reads the integration's own change as the SC's
  // edit nor takes an SC edit to another ERP's credit as written by the integration.
  await ledger.forgetCompanyErp(company.id, erpId, {
    kept: company.attributes
      ? withoutErp(company.attributes.after ?? [], erpId)
      : undefined,
    limit,
    restored: limit === null,
  });
  return edits;
}

/** Take one ERP's credit off every company it wrote. A company Commerce refuses keeps its entries. */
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

/**
 * Put back what one ERP wrote on Commerce: its own ledger entries, then its share of each
 * company's credit.
 * @param {object} params action params
 * @param {string} erpId the ERP
 * @param {object} writers the ledger's writers (lib/detach.js)
 * @param {object} deps `{ commerce: { getCompany, setCompanyCustomAttributes, setCompanyCreditLimit }, erps, ledger, current?: { getCompanyCredit } }` (`current` compares the credit with what the ERP wrote, AB-83)
 * @param {object} [options] `{ readCurrent }`, passed to the ledger's revert (lib/ledger.js)
 * @returns {Promise<{ reverted: number, failed: {id, field, error}[], editedSince: object[] }>}
 */
export async function revertErp(params, erpId, writers, deps, options) {
  const own = await deps.ledger.revertLedger(writers, erpId, options);
  const companies = await undoCompanies(params, erpId, deps);
  return {
    editedSince: [...(own.editedSince ?? []), ...companies.editedSince],
    failed: [...own.failed, ...companies.failed],
    reverted: own.reverted + companies.reverted,
  };
}
