import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { readRun, runProblem, trackRun } from "#lib/action-runs";
import * as commerce from "#lib/commerce";
import { productsNow, quantitiesNow } from "#lib/commerce-before";
import * as tierPrices from "#lib/commerce-tier-prices";
import * as balance from "#lib/company-balance";
import { detach } from "#lib/detach";
import { erp } from "#lib/erp";
import { loadErps } from "#lib/erps";
import { clearHistory, recordReset } from "#lib/history";
import * as ledger from "#lib/ledger";
import * as orderParts from "#lib/order-parts";
import { clearScheduledRuns } from "#lib/scheduled-runs";
import * as orderClient from "#src/order/commerce-order-api-client";

const NOT_FOUND = 404;

function unlistedProblem(params, erps) {
  if (!params.erp || erps.some((entry) => entry.id === String(params.erp))) {
    return null;
  }
  return `no ERP ${params.erp} in the list; the listed ERPs are ${erps
    .map((entry) => entry.id)
    .join(", ")}`;
}

const asksToClose = (params) =>
  params.closeOrders === true || params.closeOrders === "true";

function detachParams(params) {
  const { closeOrders, run, ...rest } = params;
  return asksToClose(params) ? { ...rest, closeOrders: true } : rest;
}

function closeOneProblem(params) {
  if (!(asksToClose(params) && params.erp)) {
    return null;
  }
  return `closeOrders closes every order all the ERPs hold, so it cannot be asked for one ERP (erp=${params.erp}); ask for one or the other`;
}

const closedSummary = (closed) =>
  closed
    ? `, cancelled ${closed.cancelled} order(s), refunded ${closed.refunded}, left open ${closed.commented}, closed ${closed.returnsClosed} return(s), ${closed.failed.length} failed`
    : "";

const editedSummary = (editedSince) =>
  editedSince?.length > 0
    ? ` (${editedSince.length} edited in Commerce since the ERP wrote them)`
    : "";

const namedRunProblem = (params) =>
  params.run === undefined ? null : runProblem(params.run);

async function answerRun(params) {
  if (params.run === undefined) {
    return badRequest(
      "detach answers GET only as detach?run=<id>, which reads how the detach POSTed with that run went; POST runs a detach",
    );
  }
  const problem = runProblem(params.run);
  if (problem) {
    return badRequest(problem);
  }
  const record = await readRun("detach", String(params.run));
  if (!record) {
    return buildErrorResponse(NOT_FOUND, {
      body: { message: `no detach run ${params.run}` },
    });
  }
  return ok({ body: record });
}

async function undo(params, logger) {
  const erps = await loadErps(params);
  const problem =
    namedRunProblem(params) ??
    closeOneProblem(params) ??
    unlistedProblem(params, erps);
  if (problem) {
    return badRequest(problem);
  }
  const work = () =>
    detach(detachParams(params), {
      activity: { clearHistory, clearScheduledRuns, recordReset },
      balance,
      commerce,
      current: {
        getCompany: commerce.getCompany,
        getCompanyCredit: commerce.getCompanyCredit,
        productsNow,
        quantitiesNow,
      },
      erp,
      erps,
      ledger,
      orderClient,
      orderParts,
      tierPrices,
    });
  const result = await (params.run === undefined
    ? work()
    : trackRun("detach", String(params.run), work));
  logger.info(
    `detach${result.erp ? ` of ${result.erp}` : ""}: reverted ${result.reverted.reverted} Commerce change(s)${editedSummary(result.reverted.editedSince)}, cleared ${result.orders.cleared} order number(s)${closedSummary(result.closed)}`,
  );
  return ok({ body: result });
}

async function main(params) {
  const logger = AioLogger("erp-detach", { level: params.LOG_LEVEL || "info" });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get") {
      return await answerRun(params);
    }
    if (method === "post") {
      return await undo(params, logger);
    }
    return badRequest(`detach does not answer ${method.toUpperCase()}`);
  } catch (error) {
    logger.error(`detach failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
