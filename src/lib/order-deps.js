import {
  customerCompanyId,
  findOrderByIncrementId,
  getOrderByIncrementId,
  orders,
  productAttributes,
  setExtOrderId,
  variantsOfProduct,
  websiteCodeOfStore,
  websiteCodesOf,
} from "#lib/commerce";
import { erp } from "#lib/erp";
import { availabilityOf } from "#lib/erp-availability";
import { loadErps } from "#lib/erps";
import { recordOrderOutcome } from "#lib/history";
import { erpCustomerOf } from "#lib/key-map";
import { settingsFor } from "#lib/settings";
import { ownsLine } from "#lib/structure";
import { routeOrder } from "#router/route-order";

export function orderSyncDeps(logger) {
  return {
    addNote: (p, orderId, comment) => orders.comment(p, orderId, comment),
    companyIdOf: customerCompanyId,
    erp,
    erpCustomerOf,
    findOrder: findOrderByIncrementId,
    getOrder: getOrderByIncrementId,
    loadErps,
    logger,
    ownsSku: (p, sku, settings, websiteCode) =>
      ownsLine(p, { sku, websiteCode }, settings, {
        productAttributes,
        websiteCodesOf,
      }),
    promisesFor: (p, erpEntry, lines) => availabilityOf(p, erpEntry, lines),
    recordProgress: (order, step) =>
      recordOrderOutcome(order, step, { logger, progress: true }),
    send: routeOrder,
    setExtOrderId,
    settingsFor,
    variantsOf: (p, productId) => variantsOfProduct(p, productId),
    websiteCodeOf: async (p, storeId) => websiteCodeOfStore(p, storeId),
  };
}
