import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { redactErp } from "#lib/erp-auth";
import {
  erpsProblem,
  loadErps,
  readStoredErps,
  replaceErps,
  updateErpSettings,
} from "#lib/erps";
import { readPayload } from "#lib/webhook";

async function main(params) {
  const logger = AioLogger("erp-erps", { level: params.LOG_LEVEL || "info" });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get") {
      const stored = (await readStoredErps()).length > 0;
      const entries = (await loadErps(params)).map(redactErp);
      return ok({ body: { entries, stored } });
    }
    if (method === "put") {
      const { entries } = readPayload(params);
      const problem = erpsProblem(entries);
      if (problem) {
        return badRequest(problem);
      }
      await replaceErps(entries);
      logger.info(`ERP list replaced: ${entries.map((e) => e.id).join(", ")}`);
      return ok({ body: { entries: entries.length } });
    }
    if (method === "patch") {
      const { id, values, website } = readPayload(params);
      const { entry, problem } = await updateErpSettings(
        String(id ?? ""),
        website || undefined,
        values ?? {},
      );
      if (problem) {
        return badRequest(problem);
      }
      logger.info(
        `ERP ${entry.id} settings saved${website ? ` at ${website}` : ""}`,
      );
      return ok({ body: { entry: redactErp(entry) } });
    }
    return badRequest(`erps does not answer ${method.toUpperCase()}`);
  } catch (error) {
    logger.error(`erps failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
