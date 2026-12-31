import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordProductChange } from "#lib/history";
import { stringParameters } from "#lib/utils";

import { postProcess } from "./post.js";
import { preProcess } from "./pre.js";
import { sendData } from "./sender.js";
import { transformData } from "./transformer.js";
import { validateData } from "./validator.js";

async function main(params) {
  const logger = AioLogger("stock-commerce-updated", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);
  try {
    logger.debug(`Validate data: ${JSON.stringify(params.data)}`);
    const validation = validateData(params.data);
    if (!validation.success) {
      logger.error(`Validation failed with error: ${validation.message}`);
      return badRequest(validation.message);
    }
    logger.debug(`Transform data: ${JSON.stringify(params.data)}`);
    const transformedData = transformData(params.data);
    logger.debug(`Preprocess data: ${stringParameters(params)}`);
    const preProcessed = preProcess(params, transformedData);
    logger.debug(`Start sending data: ${stringParameters(params)}`);
    const result = await sendData(params, transformedData, preProcessed);
    if (result.sku) {
      await recordProductChange(
        "stock-changed",
        result.sku,
        activityOf(result),
        logger,
      );
    }
    if (!result.success) {
      logger.error(`Send data failed: ${result.message}`);
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    logger.debug(`Postprocess data: ${stringParameters(params)}`);
    postProcess(params, transformedData, preProcessed, result);
    logger.debug("Process finished successfully");
    return ok("Stock updated successfully");
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

function activityOf(result) {
  const product = `Product ${result.sku}`;
  if (!result.success) {
    return {
      message: `${product}: stock not sent to the ERP: ${result.message}`,
      outcome: "failed",
    };
  }
  const to = result.erp?.name ?? "the ERP";
  const stock = result.warehouses.map(({ name, quantity }) => ({
    name,
    quantity,
  }));
  return {
    message: `${product}: told ${to} its stock.`,
    outcome: "sent",
    stock,
    ...(result.erp ? { erpIds: [result.erp.id] } : {}),
  };
}

export { main };
