import {
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordPricePublish } from "#lib/history";
import { describePublish, publishPrices } from "#lib/publish-prices";
import { dueMoment, SCHEDULED_JOBS, scheduleOf } from "#lib/schedule";
import { claimDueMoment, recordScheduledRun } from "#lib/scheduled-runs";
import { settingsFor } from "#lib/settings";

const JOBS = Object.freeze({
  prices: {
    describe: describePublish,
    run: async (params, logger) => {
      const published = await publishPrices(params);
      if (published.problem) {
        return published;
      }
      const { changes, ...total } = published;
      await recordPricePublish({ ...total, changes }, "schedule", logger);
      return total;
    },
  },
});

async function runIfDue(id, params, settings, now, logger) {
  const schedule = scheduleOf(settings, id);
  let moment;
  try {
    moment = await claimDueMoment(id, (after) =>
      dueMoment(schedule, after, now),
    );
  } catch (error) {
    logger.error(
      `scheduled ${id} not run, its record is unreadable: ${error.message}`,
    );
    return { error: error.message, id, ran: false };
  }
  if (!moment) {
    return { id, ran: false };
  }
  const at = moment.toISOString();
  try {
    const result = await JOBS[id].run(params, logger);
    logger.info(`scheduled ${id} for ${at}: ${JOBS[id].describe(result)}`);
    await recordScheduledRun(id, result);
    return { id, moment: at, ran: true, result };
  } catch (error) {
    logger.error(`scheduled ${id} for ${at} failed: ${error.message}`);
    await recordScheduledRun(id, { error: error.message });
    return { error: error.message, id, moment: at, ran: true };
  }
}

async function main(params) {
  const logger = AioLogger("erp-scheduled", {
    level: params.LOG_LEVEL || "info",
  });
  const now = new Date();
  const settings = await settingsFor(null, logger);
  const jobs = [];
  for (const id of SCHEDULED_JOBS) {
    // biome-ignore lint/performance/noAwaitInLoops: one job at a time, few jobs
    jobs.push(await runIfDue(id, params, settings, now, logger));
  }
  const failed = jobs.filter((job) => job.error);
  if (failed.length > 0) {
    return internalServerError(
      failed.map((job) => `${job.id}: ${job.error}`).join("; "),
    );
  }
  return ok({ body: { jobs } });
}

export { main };
