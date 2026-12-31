import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordingErpEvent } from "#lib/erp-event-history";
import { loadErps } from "#lib/erps";
import { stringParameters } from "#lib/utils";
import { applyCombinedStatus } from "#router/combined-status";
import { recordPartMessage } from "#router/part-outcomes";

import { postProcess } from "./post.js";
import { preProcess } from "./pre.js";
import { sendData } from "./sender.js";
import { transformData } from "./transformer.js";
import { validateData } from "./validator.js";

async function speakerName(params) {
  const erps = await loadErps(params);
  if (erps.length <= 1) {
    return;
  }
  return erps.find((e) => e.id === params.data?.erpId)?.name;
}

async function handle(params) {
  const logger = AioLogger("order-external-updated", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);
  try {
    logger.debug(`Validate data: ${JSON.stringify(params.data)}`);
    const validation = validateData(params);
    if (!validation.success) {
      logger.error(`Validation failed with error: ${validation.message}`);
      return badRequest(validation.message);
    }
    logger.debug(`Transform data: ${stringParameters(params)}`);
    const transformed = transformData(params, await speakerName(params));
    logger.debug(`Preprocess data: ${stringParameters(params)}`);
    const preProcessed = preProcess(params, transformed);
    logger.debug(`Start sending data: ${JSON.stringify(transformed)}`);
    const result = await sendData(params, transformed, preProcessed);
    if (!result.success) {
      logger.error(`Send data failed: ${result.message}`);
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    logger.debug(`Postprocess data: ${stringParameters(params)}`);
    postProcess(params, transformed, preProcessed, result);
    const part = await recordPartMessage(params, "order-status", params.data);
    if (part?.matched) {
      await applyCombinedStatus(params, Number(params.data.id), part.record);
    }
    logger.debug("Process finished successfully");
    return ok("Order updated successfully");
  } catch (error) {
    logger.error(`Error processing the request: ${error}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("order-status", handle);

export { main };
