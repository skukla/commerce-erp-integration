import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { pendingOrderStatuses } from "#lib/commerce-admin-reads";
import { withErpSettings } from "#lib/erp-settings";
import { erpById, loadErps } from "#lib/erps";
import {
  resolvedSettings,
  saveProblem,
  saveSettings,
  settingsFor,
  settingsPage,
} from "#lib/settings";
import { ownershipProblem } from "#lib/structure";
import { readPayload } from "#lib/webhook";
import { ownershipOf } from "#router/ownership";

const WEBSITE_CODE = /^[a-z][a-z0-9_]*$/u;

async function settingsForErp(params, resolved) {
  const erps = await loadErps(params);
  const entry = erpById(erps, String(params.erp));
  if (!entry) {
    return badRequest(`no ERP ${params.erp} in the list`);
  }
  const owns = erps.length > 1 ? ownershipOf(entry) : {};
  return ok({
    body: {
      default: { ...withErpSettings(resolved.default, entry), ...owns },
      websites: Object.fromEntries(
        Object.entries(resolved.websites).map(([code, values]) => [
          code,
          { ...withErpSettings(values, entry, code), ...owns },
        ]),
      ),
    },
  });
}

async function main(params) {
  const logger = AioLogger("erp-settings", {
    level: params.LOG_LEVEL || "info",
  });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get" && params.websites !== undefined) {
      const codes = String(params.websites)
        .split(",")
        .map((code) => code.trim())
        .filter(Boolean);
      if (codes.some((code) => !WEBSITE_CODE.test(code))) {
        return badRequest(
          "websites is a comma-separated list of website codes",
        );
      }
      const resolved = await resolvedSettings(codes, logger);
      if (params.erp === undefined) {
        return ok({ body: resolved });
      }
      return await settingsForErp(params, resolved);
    }
    if (method === "get") {
      const [page, confirmStatuses] = await Promise.all([
        settingsPage(params, params.scope || undefined, {
          refresh: String(params.refresh) === "true",
        }),
        pendingOrderStatuses(params).catch((error) => {
          logger.warn(`order statuses not read: ${error.message}`);
          return null;
        }),
      ]);
      return ok({ body: { ...page, confirmStatuses } });
    }
    if (method === "patch") {
      const body = readPayload(params);
      const problem =
        saveProblem(body.values) ?? (await ownershipAfter(body.values, logger));
      if (problem) {
        return badRequest(problem);
      }
      await saveSettings(body.scope || undefined, body.values);
      logger.info(
        `settings saved at ${body.scope || "default"}: ${Object.keys(body.values).join(", ")}`,
      );
      return ok({ body: await settingsPage(params, body.scope || undefined) });
    }
    return badRequest(`settings does not answer ${method.toUpperCase()}`);
  } catch (error) {
    logger.error(`settings failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

async function ownershipAfter(values, logger) {
  const touched = Object.keys(values).some((name) =>
    name.startsWith("structure_owns"),
  );
  if (!touched) {
    return null;
  }
  return ownershipProblem({ ...(await settingsFor(null, logger)), ...values });
}

export { main };
