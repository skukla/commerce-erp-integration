import { HTTP_INTERNAL_SERVER_ERROR } from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { warehousesOfSku } from "#lib/commerce";
import { withEventId } from "#lib/commerce-events";
import {
  discontinueElsewhere,
  restoreAtOwner,
} from "#lib/discontinue-elsewhere";
import { erp } from "#lib/erp";
import { erpTold, loadErps } from "#lib/erps";
import { ownerParams } from "#lib/owner-params";

async function reconcileSalesStatus(params, sku, ownerId) {
  const erps = await loadErps(params);
  const logger = AioLogger("product-commerce-updated", {
    level: params.LOG_LEVEL || "info",
  });
  const restored = await restoreAtOwner(params, sku, ownerId, erps, logger);
  const discontinued = await discontinueElsewhere(
    params,
    sku,
    ownerId,
    erps,
    logger,
  );
  return {
    ...(restored.length > 0 ? { restoredIn: restored } : {}),
    ...(discontinued.length > 0 ? { discontinuedIn: discontinued } : {}),
  };
}

async function sendData(params, data) {
  try {
    const sku = data.products?.[0]?.sku;
    const to = sku ? await ownerParams(params, sku) : { params };
    if (to.skip) {
      return { message: to.skip, skipped: true, success: true };
    }
    const stock = sku
      ? [{ sku, warehouses: await warehousesOfSku(params, sku) }]
      : [];
    const res = await erp.importRecords(to.params, {
      ...data,
      origin: withEventId(data.origin, params),
      ...(stock.length ? { stock } : {}),
    });
    if (!res.ok) {
      return {
        message: res.data?.errorMessage || `ERP answered ${res.status}`,
        statusCode: res.status,
        success: false,
      };
    }
    const told = await erpTold(params, to.ownerId);
    const erpOf = told ? { erp: told } : {};
    if (sku && to.ownerId) {
      return {
        success: true,
        ...erpOf,
        ...(await reconcileSalesStatus(params, sku, to.ownerId)),
      };
    }
    return { success: true, ...erpOf };
  } catch (error) {
    return {
      message: error.message,
      statusCode: HTTP_INTERNAL_SERVER_ERROR,
      success: false,
    };
  }
}

export { sendData };
