import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordingErpEvent } from "#lib/erp-event-history";
import { stringParameters } from "#lib/utils";
import { returnReceivedFromErp } from "#router/return-received";

async function handle(params) {
  const logger = AioLogger("order-external-return-updated", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);
  try {
    const result = await returnReceivedFromErp(params, params.data);
    if ("busy" in result) {
      return buildErrorResponse(503, { body: { message: result.reason } });
    }
    if (!result.matched) {
      return badRequest(result.reason);
    }
    logger.info(result.message);
    return ok(result.message);
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("return", handle);

export { main };
