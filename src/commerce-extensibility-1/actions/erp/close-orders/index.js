import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { readRun, runProblem, trackRun } from "#lib/action-runs";
import { closeStoreOrders, resolveScope } from "#lib/close-store-orders";
import * as commerce from "#lib/commerce";
import * as storeScope from "#lib/commerce-store-scope";
import { erp } from "#lib/erp";
import { loadErps } from "#lib/erps";
import * as orderParts from "#lib/order-parts";
import { scopeIsEmpty, scopeOf } from "#lib/store-scope";
import * as orderClient from "#src/order/commerce-order-api-client";

const NOT_FOUND = 404;
const KIND = "close-orders";

const today = () => new Date().toISOString().slice(0, 10);

function requestProblem(params, scope) {
  if (params.erp) {
    return `close-orders closes the orders of every ERP the integration serves, so it cannot be asked for one ERP (erp=${params.erp})`;
  }
  if (scopeIsEmpty(scope)) {
    return "name the stores (stores) or websites (websites) whose orders to close, by code";
  }
  return params.run === undefined ? null : runProblem(params.run);
}

async function answerRun(params) {
  if (params.run === undefined) {
    return badRequest(
      "close-orders answers GET only as close-orders?run=<id>, which reads how the close POSTed with that run went; POST closes",
    );
  }
  const problem = runProblem(params.run);
  if (problem) {
    return badRequest(problem);
  }
  const record = await readRun(KIND, String(params.run));
  if (!record) {
    return buildErrorResponse(NOT_FOUND, {
      body: { message: `no close-orders run ${params.run}` },
    });
  }
  return ok({ body: record });
}

async function close(params, logger) {
  const scope = scopeOf(params);
  const problem = requestProblem(params, scope);
  if (problem) {
    return badRequest(problem);
  }
  const deps = {
    commerce,
    erp,
    erps: await loadErps(params),
    orderClient,
    orderParts,
    storeScope,
    today,
  };
  const { viewIds, unknown } = await resolveScope(params, scope, deps);
  if (unknown.length > 0) {
    return badRequest(
      `the store has no ${unknown.join(", ")}; nothing was closed`,
    );
  }
  const { erp: _erp, run, stores: _s, websites: _w, ...rest } = params;
  const work = () => closeStoreOrders(rest, scope, viewIds, deps);
  const result = await (run === undefined
    ? work()
    : trackRun(KIND, String(run), work));
  const { closed } = result;
  logger.info(
    `close-orders in views ${viewIds.join(", ") || "(none)"}: cancelled ${closed.cancelled}, refunded ${closed.refunded}, left open ${closed.commented}, already closed ${closed.alreadyClosed}, closed ${closed.returnsClosed} return(s), ${closed.failed.length} failed`,
  );
  return ok({ body: result });
}

async function main(params) {
  const logger = AioLogger("erp-close-orders", {
    level: params.LOG_LEVEL || "info",
  });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get") {
      return await answerRun(params);
    }
    if (method === "post") {
      return await close(params, logger);
    }
    return badRequest(`close-orders does not answer ${method.toUpperCase()}`);
  } catch (error) {
    logger.error(`close-orders failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
