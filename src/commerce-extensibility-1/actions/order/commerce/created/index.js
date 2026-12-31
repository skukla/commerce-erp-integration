import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordOrderOutcome } from "#lib/history";
import { orderSyncDeps } from "#lib/order-deps";
import { resetClosedAnswer } from "#lib/reset-closed";
import { routeOrder } from "#router/route-order";

async function main(params) {
  const logger = AioLogger("order-commerce-created", {
    level: params.LOG_LEVEL || "info",
  });
  try {
    const order = params.data?.value ?? params.data;
    const result =
      (await resetClosedAnswer(params, order)) ??
      (await routeOrder(params, order, orderSyncDeps(logger)));
    logger.info(result.message);
    await recordOrderOutcome(order, result, { logger });
    if (result.outcome === "held" || result.outcome === "failed") {
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    if (result.outcome === "dropped") {
      return badRequest(result.message);
    }
    return ok({ body: { message: result.message } });
  } catch (error) {
    logger.error(`order event failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
