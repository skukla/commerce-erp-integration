import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { orderChangeFromCommerce } from "#lib/commerce-changes";
import { erp } from "#lib/erp";
import { recordCommerceChange } from "#lib/history";
import { resetClosedAnswer } from "#lib/reset-closed";
import { settingsFor } from "#lib/settings";
import { orderChangeToParts } from "#router/part-changes";

async function main(params) {
  const logger = AioLogger("order-commerce-changed", {
    level: params.LOG_LEVEL || "info",
  });
  try {
    const order = params.data?.value ?? params.data;
    const result =
      (await resetClosedAnswer(params, order)) ??
      (await orderChangeToParts(params, order)) ??
      (await orderChangeFromCommerce(params, order, { erp, settingsFor }));
    logger.info(result.message);
    await recordCommerceChange(
      "changed",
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
    logger.error(`changed event failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
