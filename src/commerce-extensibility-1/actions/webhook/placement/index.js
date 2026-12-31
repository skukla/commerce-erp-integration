import {
  exceptionOperation,
  ok,
  successOperation,
} from "@adobe/aio-commerce-sdk/webhooks/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { paramsForErp } from "#adapters/contract";
import { erpRequest } from "#lib/erp";
import { availabilityOf } from "#lib/erp-availability";
import { listErps, loadErps } from "#lib/erps";
import { erpCustomerOf } from "#lib/key-map";
import { orderSyncDeps } from "#lib/order-deps";
import { ownershipReaders } from "#lib/ownership-readers";
import { assessPlacement, creditVerdict } from "#lib/placement-checks";
import { ownsLine } from "#lib/structure";
import { readPayload } from "#lib/webhook";
import { linesOf, splitLines } from "#router/route-order";

const ERP_TIMEOUT_MS = 4000;

export const PLACEMENT_DEADLINE_MS = 8000;

const ALLOW = ok(successOperation());

function answerOf(res) {
  if (!res.ok) {
    throw new Error(`the ERP answered ${res.status}`);
  }
  return res.data;
}

export function placementDeps(params, logger) {
  const sync = orderSyncDeps(logger);
  const readers = ownershipReaders();
  const split = {
    logger,
    ownsSku: (p, sku, settings, websiteCode) =>
      ownsLine(p, { sku, websiteCode }, settings, readers),
    websiteCodeOf: sync.websiteCodeOf,
  };
  return {
    availability: (erp, lines) =>
      availabilityOf(params, erp, lines, ERP_TIMEOUT_MS),
    companyIdOf: (order) =>
      order.customer_id === undefined || order.customer_id === null
        ? Promise.resolve(null)
        : sync.companyIdOf(params, order.customer_id),
    creditCheck: async (erp, partnerId, net, currency) => {
      const res = await erpRequest(paramsForErp(params, erp), "partners", {
        body: { currency, net },
        method: "POST",
        path: `/${encodeURIComponent(partnerId)}/credit-check`,
        timeoutMs: ERP_TIMEOUT_MS,
      });
      return answerOf(res);
    },
    erpCustomerOf,
    logger,
    splitByErp: async (order) => {
      const stored = await loadErps(params);
      const erps = stored.length > 0 ? stored : listErps(params);
      readers.expect(linesOf(order).map((line) => line.sku));
      const { byErp } = await splitLines(params, order, erps, split);
      return erps
        .filter((entry) => byErp.has(entry.id))
        .map((entry) => ({ erp: entry, lines: byErp.get(entry.id) }));
    },
  };
}

function summary(assessment) {
  return assessment.results
    .map((r) => {
      const promised = Array.isArray(r.promises)
        ? `${r.promises.filter((p) => p.canPromiseNow).length}/${r.promises.length} promised now`
        : "availability unavailable";
      return `${r.erpName}: credit ${r.credit.status ?? "n/a"} (net ${r.credit.net}); ${promised}`;
    })
    .join(" | ");
}

async function withinDeadline(checks) {
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), PLACEMENT_DEADLINE_MS);
  });
  try {
    return await Promise.race([checks, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function main(params) {
  const logger = AioLogger("webhook-placement", {
    level: params.LOG_LEVEL || "info",
  });
  try {
    const payload = readPayload(params);
    const order = payload.order ?? payload.data?.order ?? payload;
    if (!order?.items) {
      logger.info(
        `no order lines in the payload (keys: ${Object.keys(payload).join(", ") || "none"}); the order goes through`,
      );
      return ALLOW;
    }
    const assessment = await withinDeadline(
      assessPlacement(order, {
        ...placementDeps(params, logger),
        currency: order.base_currency_code || "USD",
      }),
    );
    if (!assessment) {
      logger.warn(
        `placement checks did not finish in ${PLACEMENT_DEADLINE_MS} ms; the order goes through`,
      );
      return ALLOW;
    }
    logger.info(`placement checks — ${summary(assessment) || "no owning ERP"}`);
    const verdict = creditVerdict(assessment);
    if (verdict.block) {
      logger.info(`order refused: ${verdict.reason}`);
      return ok(exceptionOperation(verdict.reason));
    }
    return ALLOW;
  } catch (error) {
    logger.error(
      `placement checks failed, the order goes through: ${error.message}`,
    );
    return ALLOW;
  }
}

export { main };
