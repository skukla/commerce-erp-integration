import { listWebsites } from "#lib/commerce";
import * as tierPrices from "#lib/commerce-tier-prices";
import { ownedByErp } from "#lib/contract-prices";
import { withErpSettings } from "#lib/erp-settings";
import { commerceCompanyOf } from "#lib/key-map";
import * as ledger from "#lib/ledger";
import { ownershipReaders } from "#lib/ownership-readers";
import { websiteSettings } from "#lib/settings";

export function websiteIdsResolver(params, entry) {
  let sites = null;
  return async (salesOrg) => {
    if (!sites) {
      const websites = await listWebsites(params);
      sites = await Promise.all(
        websites.map(async (site) => ({
          id: site.id,
          salesOrg: withErpSettings(
            await websiteSettings(site.code),
            entry,
            site.code,
          ).structure_sales_org,
        })),
      );
    }
    return sites.filter((s) => s.salesOrg === salesOrg).map((s) => s.id);
  };
}

export function contractPriceDeps(
  params,
  erps,
  erpId,
  readers = ownershipReaders(),
) {
  return {
    commerceCompanyOf,
    expectSkus: readers.expect,
    ledger,
    ownsSku: ownedByErp(params, erps, erpId, readers),
    tierPrices,
    websiteIdsOf: websiteIdsResolver(
      params,
      erps.find((entry) => entry.id === erpId),
    ),
  };
}
