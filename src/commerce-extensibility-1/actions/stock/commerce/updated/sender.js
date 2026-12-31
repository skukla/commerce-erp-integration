import { HTTP_INTERNAL_SERVER_ERROR } from "@adobe/aio-commerce-sdk/core/responses";

import { skuForProductId, warehousesOfSku } from "#lib/commerce";
import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";
import { erp } from "#lib/erp";
import { erpTold } from "#lib/erps";
import { ownerParams } from "#lib/owner-params";

async function sendData(params, transformed) {
  try {
    const sku = await skuForProductId(params, transformed.productId);
    if (!sku) {
      return {
        message: `no product with id ${transformed.productId}`,
        statusCode: 404,
        success: false,
      };
    }
    const to = await ownerParams(params, sku);
    if (to.skip) {
      return { message: to.skip, skipped: true, success: true };
    }
    const warehouses = await warehousesOfSku(params, sku);
    const res = await erp.importRecords(to.params, {
      origin: originOf(COMMERCE_EVENTS.stockItemSaved, params, sku),
      stock: [{ sku, warehouses }],
    });
    if (!res.ok) {
      return {
        message: res.data?.errorMessage || `ERP answered ${res.status}`,
        sku,
        statusCode: res.status,
        success: false,
      };
    }
    const told = await erpTold(params, to.ownerId);
    return { sku, success: true, warehouses, ...(told ? { erp: told } : {}) };
  } catch (error) {
    return {
      message: error.message,
      statusCode: HTTP_INTERNAL_SERVER_ERROR,
      success: false,
    };
  }
}

export { sendData };
