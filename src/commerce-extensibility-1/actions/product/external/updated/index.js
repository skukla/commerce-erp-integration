import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { nameOf, priceOf } from "#lib/commerce-before";
import { currentProduct, currentProductEvent } from "#lib/erp-current";
import { recordingErpEvent } from "#lib/erp-event-history";
import { eventErpId, loadErps } from "#lib/erps";
import { recordProductWrite } from "#lib/ledger";
import { noteProductWrite } from "#lib/own-writes";
import { stringParameters } from "#lib/utils";
import { paramsOfEvent, UNATTRIBUTED } from "#router/erp-params";

import { postProcess } from "./post.js";
import { preProcess } from "./pre.js";
import { sendData } from "./sender.js";
import { transformData } from "./transformer.js";
import { validateData } from "./validator.js";

async function handle(params) {
  const logger = AioLogger("product-external-updated", {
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
    const { erpId, sku } = params.data;
    const erps = await loadErps(params);
    const erpParams = paramsOfEvent(params, erps, erpId);
    if (!erpParams) {
      return badRequest(UNATTRIBUTED);
    }
    const product = await currentProduct(erpParams, sku);
    if (!product) {
      return badRequest(`The ERP has no product ${sku}; nothing to apply`);
    }
    const current = {
      ...params,
      data: currentProductEvent(sku, product, params.data.changed),
    };
    if (current.data.changed.length === 0) {
      return ok("Nothing Commerce holds changed: no write");
    }
    logger.debug(`Transform data: ${stringParameters(current)}`);
    const transformed = transformData(current);
    logger.debug(`Preprocess data: ${stringParameters(params)}`);
    const preProcessed = preProcess(current, transformed);
    const beforePrice = await priceOf(params, transformed.product.sku);
    const beforeName = await nameOf(params, transformed.product.sku);
    await noteProductWrite(transformed.product.sku, transformed.product);
    logger.debug(`Start sending data: ${JSON.stringify(transformed)}`);
    const result = await sendData(current, transformed, preProcessed, logger);
    if (!result.success) {
      logger.error(`Send data failed: ${result.message}`);
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    const ledgerErpId = eventErpId(erps, erpId);
    if (beforePrice !== undefined && transformed.product.price !== undefined) {
      await recordProductWrite({
        after: Number(transformed.product.price),
        before: beforePrice,
        erpId: ledgerErpId,
        field: "price",
        sku: transformed.product.sku,
      });
    }
    if (beforeName !== undefined && transformed.product.name !== undefined) {
      await recordProductWrite({
        after: transformed.product.name,
        before: beforeName,
        erpId: ledgerErpId,
        field: "name",
        sku: transformed.product.sku,
      });
    }
    logger.debug(`Postprocess data: ${stringParameters(params)}`);
    postProcess(current, transformed, preProcessed, result);
    logger.debug("Process finished successfully");
    return ok("Product updated successfully");
  } catch (error) {
    logger.error(`Error processing the request: ${error}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("product", handle);

export { main };
