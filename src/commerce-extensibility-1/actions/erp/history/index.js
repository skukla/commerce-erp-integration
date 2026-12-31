import {
  badRequest,
  buildErrorResponse,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";
import openwhisk from "openwhisk";

import { paramsForErp } from "#adapters/contract";
import { getCompany, getOrderByIncrementId } from "#lib/commerce";
import { erp } from "#lib/erp";
import { HANDLER_ACTIONS, readErpEvent } from "#lib/erp-event-history";
import { loadErps } from "#lib/erps";
import { readHistory, recordOrderOutcome } from "#lib/history";
import { nameCompanies } from "#lib/history-names";
import { commerceCompanyOf } from "#lib/key-map";
import { orderSyncDeps } from "#lib/order-deps";
import { readOrderParts } from "#lib/order-parts";
import { retryOrderToErp } from "#lib/order-sync";
import { buildOrderTrace } from "#lib/order-trace";
import { jobsWithSchedules } from "#lib/schedule";
import { readScheduledRuns } from "#lib/scheduled-runs";
import { settingsFor } from "#lib/settings";
import { splitExtOrderId } from "#lib/structure";
import { readPayload } from "#lib/webhook";
import { orderHolders } from "#router/order-holders";

const ORDER_NUMBER = /^[A-Za-z0-9-]{1,50}$/u;
const EVENT_ID = /^[A-Za-z0-9-]{1,100}$/u;
const NOT_FOUND = 404;
const TRACE_TIMEOUT_MS = 5000;

async function main(params) {
  const logger = AioLogger("erp-history", {
    level: params.LOG_LEVEL || "info",
  });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "post") {
      const { eventId, incrementId } = readPayload(params);
      if (eventId !== undefined) {
        return await retryErpEvent(eventId, logger);
      }
      if (typeof incrementId !== "string" || !ORDER_NUMBER.test(incrementId)) {
        return badRequest("Name the order to retry by its order number.");
      }
      const result = await retryOrderToErp(
        params,
        incrementId,
        orderSyncDeps(logger),
      );
      logger.info(`retry: ${result.message}`);
      await recordOrderOutcome({ increment_id: incrementId }, result, {
        logger,
        retriedBy: "admin",
      });
      const [entry] = await readHistory({ ref: incrementId });
      return ok({
        body: { entry, message: result.message, outcome: result.outcome },
      });
    }
    if (params.trace !== undefined) {
      const incrementId = String(params.trace);
      if (!ORDER_NUMBER.test(incrementId)) {
        return badRequest("Name the order to follow by its order number.");
      }
      return ok({
        body: { trace: await traceOrder(params, incrementId, logger) },
      });
    }
    if (params.scheduled === "true") {
      const [runs, settings] = await Promise.all([
        readScheduledRuns(),
        settingsFor(null, logger),
      ]);
      return ok({ body: { scheduled: jobsWithSchedules(runs, settings) } });
    }
    const filter = {
      failedOnly: params.failedOnly === "true",
      ...(params.ref ? { ref: String(params.ref) } : {}),
    };
    const erps = await loadErps(params);
    const entries =
      erps.length <= 1
        ? await readHistory(filter)
        : await historyOfErps(filter, erps, params.erp);
    return ok({
      body: { entries: await nameCompanies(entries, companyReaders(params)) },
    });
  } catch (error) {
    logger.error(`history failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

function companyReaders(params) {
  return {
    companyOf: (partnerId, erpId) => commerceCompanyOf(partnerId, erpId),
    nameOf: async (id) => (await getCompany(params, id))?.company_name,
  };
}

const PAGE = 100;

async function historyOfErps(filter, erps, asked) {
  const wanted = asked ? String(asked) : "";
  const entries = await readHistory(
    wanted ? { ...filter, limit: Number.POSITIVE_INFINITY } : filter,
  );
  const named = await Promise.all(
    entries.map(async (entry) => ({
      ...entry,
      erpIds: await erpIdsOf(entry, erps),
    })),
  );
  return wanted
    ? named.filter((entry) => entry.erpIds.includes(wanted)).slice(0, PAGE)
    : named;
}

async function erpIdsOf(entry, erps) {
  if (entry.direction === "from-erp") {
    const id = entry.event?.data?.erpId;
    return erps.some((e) => e.id === id) ? [id] : [];
  }
  if (entry.kind === "reset") {
    return erps.map((e) => e.id);
  }
  if (Array.isArray(entry.erpIds)) {
    return erps.filter((e) => entry.erpIds.includes(e.id)).map((e) => e.id);
  }
  if (entry.kind !== "order") {
    return [];
  }
  const { parts } = await readOrderParts(entry.ref);
  return erps.filter((e) => parts[e.id]).map((e) => e.id);
}

async function retryErpEvent(eventId, logger) {
  if (typeof eventId !== "string" || !EVENT_ID.test(eventId)) {
    return badRequest("Name the ERP event to retry by its id.");
  }
  const saved = await readErpEvent(eventId);
  const name = saved && HANDLER_ACTIONS[saved.kind];
  if (!name) {
    return buildErrorResponse(NOT_FOUND, {
      body: { message: `The history has no ERP event ${eventId}.` },
    });
  }
  await openwhisk().actions.invoke({
    blocking: true,
    name,
    params: {
      __retriedBy: "admin",
      data: saved.event.data,
      id: eventId,
      type: saved.event.type,
    },
    result: true,
  });
  const entry = await readErpEvent(eventId);
  logger.info(`retry of ERP event ${eventId}: ${entry?.outcome}`);
  return ok({
    body: { entry, message: entry?.message, outcome: entry?.outcome },
  });
}

async function traceOrder(params, incrementId, logger) {
  const erps = await loadErps(params);
  if (erps.length > 1) {
    return traceAcrossErps(params, erps, incrementId, logger);
  }
  const { commerceOrder, commerceUnavailable, crossings } =
    await readCommerceSide(params, incrementId, logger);
  const erpNumber =
    splitExtOrderId(commerceOrder?.ext_order_id).number ??
    (commerceUnavailable
      ? await erpNumberByReference(params, incrementId, logger)
      : undefined);
  const answered = erpNumber
    ? await askForOrder(params, erpNumber, logger)
    : { ok: false };
  return buildOrderTrace({
    commerceOrder,
    commerceUnavailable,
    crossings,
    erpName: params.ERP_DISPLAY_NAME || "the ERP",
    erpOrder: answered.ok ? answered.data : null,
    incrementId,
  });
}

async function readCommerceSide(params, incrementId, logger) {
  let commerceUnavailable = false;
  const [commerceOrder, crossings] = await Promise.all([
    getOrderByIncrementId(params, incrementId).catch((error) => {
      logger.warn(`trace: Commerce order ${incrementId}: ${error.message}`);
      commerceUnavailable = true;
      return null;
    }),
    readHistory({ ref: incrementId }),
  ]);
  return { commerceOrder, commerceUnavailable, crossings };
}

function askForOrder(erpParams, erpNumber, logger) {
  return erp.order(erpParams, erpNumber, TRACE_TIMEOUT_MS).catch((error) => {
    logger.warn(`trace: ERP order ${erpNumber}: ${error.message}`);
    return { ok: false };
  });
}

async function traceAcrossErps(params, erps, incrementId, logger) {
  const [side, record] = await Promise.all([
    readCommerceSide(params, incrementId, logger),
    readOrderParts(incrementId),
  ]);
  const holders = await orderHolders(params, erps, {
    byReference: (erpParams) =>
      erpNumberByReference(erpParams, incrementId, logger),
    extOrderId: side.commerceOrder?.ext_order_id,
    incrementId,
    searchAll: side.commerceUnavailable,
  });
  const erpOrders = await Promise.all(
    holders.map(async ({ entry, number }) => {
      const answered = await askForOrder(
        paramsForErp(params, entry),
        number,
        logger,
      );
      return {
        erpName: entry.name,
        erpOrder: answered.ok ? answered.data : null,
        number,
      };
    }),
  );
  return buildOrderTrace({
    ...side,
    erpName: holders.map(({ entry }) => entry.name).join(" and ") || "the ERPs",
    erpNames: Object.fromEntries(erps.map((entry) => [entry.id, entry.name])),
    erpOrders,
    incrementId,
    parts: partsOf(record, erps),
  });
}

function partsOf(record, erps) {
  return erps
    .filter((entry) => record.parts[entry.id])
    .map((entry) => ({
      ...record.parts[entry.id],
      erpId: entry.id,
      erpName: entry.name,
    }));
}

async function erpNumberByReference(params, incrementId, logger) {
  try {
    const answer = await erp.ordersByReference(
      params,
      incrementId,
      TRACE_TIMEOUT_MS,
    );
    return answer.ok ? answer.data?.items?.[0]?.number : undefined;
  } catch (error) {
    logger.warn(`trace: ERP orders for ${incrementId}: ${error.message}`);
  }
}

export { main };
