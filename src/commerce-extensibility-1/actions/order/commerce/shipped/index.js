import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { shipmentFromCommerce } from "#lib/commerce-changes";
import { erp } from "#lib/erp";
import { recordCommerceChange } from "#lib/history";
import { resetClosedAnswerOfOrder } from "#lib/reset-closed";
import { settingsFor } from "#lib/settings";
import { fulfilmentFromCommerce } from "#router/part-fulfilment";
import { getOrder } from "#src/order/commerce-order-api-client";

async function main(params) {
  const logger = AioLogger("order-commerce-shipped", {
    level: params.LOG_LEVEL || "info",
  });
  try {
    const shipment = params.data?.value ?? params.data;
    const result =
      (await resetClosedAnswerOfOrder(params, shipment?.order_id, getOrder)) ??
      (await fulfilmentFromCommerce(
        params,
        "shipment",
        params.data?.value ?? params.data,
      )) ??
      (await shipmentFromCommerce(params, params.data?.value ?? params.data, {
        erp,
        getOrder,
        settingsFor,
      }));
    logger.info(result.message);
    await recordCommerceChange(
      "shipped",
      params.data?.value ?? params.data,
      result,
      { logger },
    );
    if (result.outcome === "held") {
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    if (result.outcome === "dropped") {
      return badRequest(result.message);
    }
    return ok({ body: { message: result.message } });
  } catch (error) {
    logger.error(`shipped event failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
