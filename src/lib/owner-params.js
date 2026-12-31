import { productAttributes, websiteCodesOf } from "#lib/commerce";
import { loadErps } from "#lib/erps";
import { settingsFor } from "#lib/settings";
import { ownsSku } from "#lib/structure";
import { ownerParamsOf } from "#router/erp-params";

export async function ownerParams(params, sku) {
  return ownerParamsOf(params, sku, {
    erps: await loadErps(params),
    ownsSku: (p, s, settings) =>
      ownsSku(p, s, settings, { productAttributes, websiteCodesOf }),
    settingsFor,
  });
}
