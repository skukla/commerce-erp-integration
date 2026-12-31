import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { readRun, runProblem, trackRun } from "#lib/action-runs";
import { recordPricePublish } from "#lib/history";
import { describePublish, pickErps, publishTo } from "#lib/publish-prices";
import { readPayload } from "#lib/webhook";

const NOT_FOUND = 404;

const namedRun = (params) => readPayload(params).run ?? params.run;

async function answerRun(params) {
  const run = namedRun(params);
  if (run === undefined) {
    return badRequest(
      "prices answers GET only as prices?run=<id>, which reads how the publish POSTed with that run went; POST publishes",
    );
  }
  const problem = runProblem(run);
  if (problem) {
    return badRequest(problem);
  }
  const record = await readRun("prices", String(run));
  if (!record) {
    return buildErrorResponse(NOT_FOUND, {
      body: { message: `no prices run ${run}` },
    });
  }
  return ok({ body: record });
}

async function publish(params, logger) {
  const run = namedRun(params);
  const problem = run === undefined ? null : runProblem(run);
  if (problem) {
    return badRequest(problem);
  }
  const picked = await pickErps(params, readPayload(params).erpId);
  if (picked.problem) {
    return badRequest(picked.problem);
  }
  const work = async () => {
    const { changes, ...total } = await publishTo(
      params,
      picked.erps,
      picked.targets,
    );
    await recordPricePublish({ ...total, changes }, "demo-builder", logger);
    return total;
  };
  const result = await (run === undefined
    ? work()
    : trackRun("prices", String(run), work));
  logger.info(describePublish(result));
  return ok({ body: result });
}

async function main(params) {
  const logger = AioLogger("erp-prices", { level: params.LOG_LEVEL || "info" });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get") {
      return await answerRun(params);
    }
    if (method === "post") {
      return await publish(params, logger);
    }
    return badRequest(`prices does not answer ${method.toUpperCase()}`);
  } catch (error) {
    logger.error(`prices failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
