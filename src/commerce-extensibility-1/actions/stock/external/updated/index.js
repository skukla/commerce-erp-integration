import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { productAttributes, websiteCodesOf } from "#lib/commerce";
import { quantityOf } from "#lib/commerce-before";
import { currentProducts, currentStockLines } from "#lib/erp-current";
import { recordingErpEvent } from "#lib/erp-event-history";
import { loadErps } from "#lib/erps";
import { recordProductWrite } from "#lib/ledger";
import { ownsSku } from "#lib/structure";
import { stringParameters } from "#lib/utils";
import { stockErpOf } from "#router/erp-params";

import { postProcess } from "./post.js";
import { preProcess } from "./pre.js";
import { sendData } from "./sender.js";
import { transformData } from "./transformer.js";
import { validateData } from "./validator.js";

function rememberingErps(erpOf) {
  const erpIdOf = new Map();
  const paramsOfSku = async (sku) => {
    const found = await erpOf(sku);
    erpIdOf.set(sku, found?.id);
    return found?.params ?? null;
  };
  return { erpIdOf, paramsOfSku };
}

async function handle(params) {
  const logger = AioLogger("stock-external-updated", {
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
    const { erpIdOf, paramsOfSku } = rememberingErps(
      stockErpOf(params, await loadErps(params), (p, sku, settings) =>
        ownsSku(p, sku, settings, { productAttributes, websiteCodesOf }),
      ),
    );
    const lines = currentStockLines(
      params.data,
      await currentProducts(params, params.data, paramsOfSku),
    );
    if (lines.length === 0) {
      return badRequest(
        "The ERP holds none of these products or warehouses; nothing to apply",
      );
    }
    const current = { ...params, data: lines };
    logger.debug(`Transform data: ${stringParameters(current)}`);
    const transformed = transformData(current);
    logger.debug(`Preprocess data: ${stringParameters(params)}`);
    const preProcessed = preProcess(current, transformed);
    const before = await Promise.all(
      transformed.sourceItems.map((item) =>
        quantityOf(params, item.sku, item.source_code),
      ),
    );
    logger.debug(`Start sending data: ${JSON.stringify(transformed)}`);
    const result = await sendData(current, transformed, preProcessed);
    if (!result.success) {
      logger.error(`Send data failed: ${result.message}`);
      return buildErrorResponse(result.statusCode, {
        body: { message: result.message },
      });
    }
    for (const [index, item] of transformed.sourceItems.entries()) {
      if (before[index] === undefined) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: one ledger document, in order
      await recordProductWrite({
        after: Number(item.quantity),
        before: before[index],
        erpId: erpIdOf.get(item.sku),
        extra: { source: item.source_code },
        field: "stock",
        sku: item.sku,
      });
    }
    logger.debug(`Postprocess data: ${stringParameters(params)}`);
    postProcess(current, transformed, preProcessed, result);
    logger.debug("Process finished successfully");
    return ok("Stock updated successfully");
  } catch (error) {
    logger.error(`Error processing the request: ${error}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("stock", handle);

export { main };
