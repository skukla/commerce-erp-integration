import { salesOrgOf } from "#lib/structure";

export function partnersFrom(
  companies,
  websites = [],
  salesOrgByWebsite = new Map(),
) {
  const siteById = new Map(websites.map((site) => [site.id, site]));
  return companies.map((c) => {
    const site =
      c.websiteId === undefined || c.websiteId === null
        ? null
        : siteById.get(Number(c.websiteId));
    return {
      creditLimit: c.creditLimit ?? undefined,
      id: `C${c.id}`,
      legalAddress: c.legalAddress ?? null,
      legalName: c.legalName ?? null,
      name: c.name,
      resellerId: c.resellerId ?? null,
      salesOrgs: site ? [salesOrgByWebsite.get(site.id) ?? "1000"] : [],
      vatTaxId: c.vatTaxId ?? null,
      websiteAccountClosed: Boolean(c.blocked),
    };
  });
}

export async function companyToErp(params, companyId, origin, deps) {
  const [row, websites, paired] = await Promise.all([
    deps.readCompanyRow(params, companyId),
    deps.listWebsites(params),
    deps.erpCustomerOf(companyId),
  ]);
  const site = websites.find((website) => website.id === row.websiteId);
  const salesOrgByWebsite = new Map();
  if (site) {
    const settings = await deps.websiteSettings(site.code);
    salesOrgByWebsite.set(site.id, salesOrgOf(settings).salesOrg);
  }
  const [made] = partnersFrom([row], websites, salesOrgByWebsite);
  const partner = paired ? { ...made, id: paired } : made;
  const answer = await deps.importRecords(params, {
    origin,
    partners: [partner],
  });
  if (!answer.ok) {
    throw new Error(
      `ERP import answered ${answer.status}: ${answer.data?.errorMessage || "no reason given"}`,
    );
  }
  await deps.pairCustomer(String(row.id ?? companyId), partner.id);
  return partner;
}
