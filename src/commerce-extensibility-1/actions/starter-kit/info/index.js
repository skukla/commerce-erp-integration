import {
  HTTP_OK,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import appConfig from "#app.commerce.config";

function main(params) {
  const logger = AioLogger("starter-kit-info", {
    level: params.LOG_LEVEL || "info",
  });

  try {
    logger.info("Calling the starter kit info action");
    logger.info(`Successful request: ${HTTP_OK}`);
    return ok({
      body: {
        message: {
          eventing: appConfig.eventing,
          registrations:
            'This information now lives in the "eventing" property.',
          starter_kit_version: appConfig.metadata.version,
        },
      },
    });
  } catch (error) {
    logger.error(error);
    return internalServerError(`Server error: ${error.message}`);
  }
}

export { main };
