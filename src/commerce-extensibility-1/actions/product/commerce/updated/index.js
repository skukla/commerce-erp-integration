import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordProductChange } from "#lib/history";
import { isOwnProductWrite } from "#lib/own-writes";
import { checkMissingRequestInputs, stringParameters } from "#lib/utils";

import { activityOf, SAVE_SENDS } from "../activity.js";
import { postProcess } from "./post.js";
import { preProcess } from "./pre.js";
import { sendData } from "./sender.js";
import { transformData } from "./transformer.js";
import { validateData } from "./validator.js";

async function main(params) {
  const logger = AioLogger("product-commerce-updated", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);

  const errorMessage = checkMissingRequestInputs(
    params,
    ["data.value.created_at", "data.value.updated_at"],
    [],
  );
  if (errorMessage) {
    logger.error(`Invalid request parameters: ${errorMessage}`);
    return badRequest(`Invalid request parameters: ${errorMessage}`);
  }

  const createdAt = Date.parse(params.data.value.created_at);
  const updatedAt = Date.parse(params.data.value.updated_at);
  if (createdAt === updatedAt) {
    logger.info("Product was not updated; skipping");
    return ok("Skipped: product was not updated");
  }

  try {
    logger.debug(`Validate data: ${JSON.stringify(params.data)}`);
    const validation = validateData(params.data);
    if (!validation.success) {
      logger.error(`Validation failed with error: ${validation.message}`);
      return badRequest(validation.message);
    }
    logger.debug(`Transform data: ${JSON.stringify(params.data)}`);
    const transformedData = transformData(params.data);
    const [row] = transformedData.products;
    if (
      await isOwnProductWrite(row.sku, { name: row.name, price: row.listPrice })
    ) {
      logger.info(
        `Product ${row.sku}: the save of this integration's own write; not imported`,
      );
      return ok("Skipped: the save of this integration's own write");
    }
    logger.debug(`Preprocess data: ${stringParameters(params)}`);
    const preProcessed = preProcess(params, transformedData);
    logger.debug(`Start sending data: ${stringParameters(params)}`);
    const result = await sendData(params, transformedData, preProcessed);
    // biome-ignore lint/suspicious/noUnnecessaryConditions: sendData answers skipped for a product another ERP owns; biome's inference misses it.
    if (!result.skipped) {
      await recordProductChange(
        "product-changed",
        row.sku,
        activityOf(row, result, SAVE_SENDS),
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
    return ok("Product updated successfully");
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
