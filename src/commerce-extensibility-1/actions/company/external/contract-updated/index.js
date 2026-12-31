import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { contractPriceDeps } from "#lib/contract-price-deps";
import { applyCustomerPrices } from "#lib/contract-prices";
import { recordingErpEvent } from "#lib/erp-event-history";
import { eventErpId, loadErps } from "#lib/erps";
import { stringParameters } from "#lib/utils";

function summary(partnerId, result) {
  const done = `partner ${partnerId}: ${result.written} tier price(s) written, ${result.removed} removed, ${result.unchanged} unchanged`;
  return result.skipped ? `${done}; skipped: ${result.skipped}` : done;
}

async function handle(params) {
  const logger = AioLogger("company-external-contract-updated", {
    level: params.LOG_LEVEL || "info",
  });
  logger.debug(`Received params: ${stringParameters(params)}`);
  const { partnerId, lines } = params.data ?? {};
  if (!partnerId) {
    return badRequest("the event names no partner (partnerId)");
  }
  if (!Array.isArray(lines)) {
    return badRequest("the event carries no list of lines");
  }
  const erps = await loadErps(params);
  const erpId = eventErpId(erps, params.data?.erpId);
  if (!erpId) {
    return badRequest("with several ERPs the event must name its ERP (erpId)");
  }
  try {
    const result = await applyCustomerPrices(
      params,
      { erpId, lines, partnerId },
      contractPriceDeps(params, erps, erpId),
    );
    const said = summary(partnerId, result);
    logger.info(said);
    return ok(said);
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("contract", handle);

export { main };
