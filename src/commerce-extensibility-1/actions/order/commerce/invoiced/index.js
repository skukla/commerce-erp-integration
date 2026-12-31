import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { checkoutInvoiceOf } from "#lib/checkout-invoice";
import { invoiceFromCommerce } from "#lib/commerce-changes";
import { erp } from "#lib/erp";
import { recordCommerceChange } from "#lib/history";
import { resetClosedAnswerOfOrder } from "#lib/reset-closed";
import { settingsFor } from "#lib/settings";
import { fulfilmentFromCommerce } from "#router/part-fulfilment";
import { getInvoice, getOrder } from "#src/order/commerce-order-api-client";

async function main(params) {
  const logger = AioLogger("order-commerce-invoiced", {
    level: params.LOG_LEVEL || "info",
  });
  try {
    const value = params.data?.value ?? params.data;
    const result =
      (await resetClosedAnswerOfOrder(params, value?.order_id, getOrder)) ??
      (await checkoutInvoiceOf(params, value, { getInvoice, getOrder })) ??
      (await fulfilmentFromCommerce(params, "invoice", value)) ??
      (await invoiceFromCommerce(params, value, {
        erp,
        getOrder,
        settingsFor,
      }));
    logger.info(result.message);
    await recordCommerceChange("invoiced", value, result, { logger });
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
    logger.error(`invoiced event failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
