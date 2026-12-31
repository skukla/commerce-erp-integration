import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordCommerceChange } from "#lib/history";
import { resetClosedAnswerOfOrder } from "#lib/reset-closed";
import { returnToErps } from "#router/return-pieces";
import { getOrder } from "#src/order/commerce-order-api-client";

async function main(params) {
  const logger = AioLogger("order-commerce-return-saved", {
    level: params.LOG_LEVEL || "info",
  });
  const value = params.data?.value ?? params.data;
  const returnId = Number(value?.entity_id ?? value?.id);
  if (!(Number.isFinite(returnId) && returnId > 0)) {
    return badRequest("the return event carries no entity_id");
  }
  try {
    const result =
      (await resetClosedAnswerOfOrder(params, value?.order_id, getOrder)) ??
      (await returnToErps(params, returnId));
    logger.info(result.message);
    await recordCommerceChange("returned", value, result, { logger });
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
    logger.error(`return saved event failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
