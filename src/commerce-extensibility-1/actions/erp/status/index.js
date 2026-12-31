import {
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { paramsForErp } from "#adapters/contract";
import appConfig from "#app.commerce.config";
import { erp } from "#lib/erp";
import { loadErps } from "#lib/erps";
import { readLedger } from "#lib/ledger";

async function readList(params) {
  try {
    return await loadErps(params);
  } catch {
    return [];
  }
}

const maintenanceReason = (data) => data?.maintenance?.message;

const FIGURES = [
  "appearance",
  "counts",
  "eventsPending",
  "lastImportAt",
  "lastWipeAt",
];

function figuresOf(data) {
  return Object.fromEntries(
    FIGURES.filter((key) => data?.[key] !== undefined).map((key) => [
      key,
      data[key],
    ]),
  );
}

function listedHealth(params, entry) {
  const named = { id: entry.id, name: entry.name };
  return erp.health(paramsForErp(params, entry)).then(
    (res) => {
      if (!res.ok) {
        return {
          error: `the ERP answered ${res.status}`,
          ...named,
          reachable: false,
        };
      }
      const why = maintenanceReason(res.data);
      const figures = figuresOf(res.data);
      return why
        ? { ...figures, error: why, ...named, reachable: false }
        : { ...figures, ...named, reachable: true };
    },
    (error) => ({ error: error.message, ...named, reachable: false }),
  );
}

async function healthOf(params) {
  try {
    const res = await erp.health(params);
    const why = res.ok ? maintenanceReason(res.data) : undefined;
    if (why) {
      return {
        ...res.data,
        error: why,
        ok: false,
        reachable: false,
        status: res.status,
      };
    }
    if (res.ok) {
      return { reachable: true, status: res.status, ...res.data };
    }
    return {
      error:
        res.data?.errorMessage ??
        res.data?.error ??
        `the ERP answered ${res.status}`,
      ok: false,
      reachable: false,
      status: res.status,
    };
  } catch (error) {
    return { error: error.message, ok: false, reachable: false };
  }
}

async function main(params) {
  const logger = AioLogger("erp-status", { level: params.LOG_LEVEL || "info" });
  try {
    const list = await readList(params);
    const asked = list.find((entry) => entry.id === String(params.erp ?? ""));
    const target = asked ? paramsForErp(params, asked) : params;
    const [health, ledger, erps] = await Promise.all([
      healthOf(target),
      readLedger(),
      list.length > 1
        ? Promise.all(list.map((entry) => listedHealth(params, entry)))
        : undefined,
    ]);
    return ok({
      body: {
        app: { id: appConfig.metadata.id, version: appConfig.metadata.version },
        closesOrdersByStore: true,
        closesOrdersOnReset: true,
        detachesPerErp: true,
        detachRuns: true,
        erp: health,
        erpBaseUrl: target.ERP_BASE_URL || null,
        ...(erps ? { erps } : {}),
        ledger: { entries: ledger.length },
        priceRuns: true,
        refundsOnReset: true,
      },
    });
  } catch (error) {
    logger.error(`status failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
