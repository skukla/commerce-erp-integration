import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { paramsForErp } from "#adapters/contract";
import { listWebsites, readCompanyRow } from "#lib/commerce";
import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";
import { companyToErp } from "#lib/company-sync";
import { erp } from "#lib/erp";
import { loadErps, SINGLE_ERP_ID } from "#lib/erps";
import { recordCompanySave } from "#lib/history";
import { erpCustomerOf, pairCustomer } from "#lib/key-map";
import { websiteSettings } from "#lib/settings";

async function main(params) {
  const logger = AioLogger("company-commerce-saved", {
    level: params.LOG_LEVEL || "info",
  });
  const company = params.data?.value ?? params.data ?? {};
  const companyId = Number(company.entity_id ?? company.id);
  if (!(Number.isInteger(companyId) && companyId > 0)) {
    return badRequest("the company event carries no company id");
  }
  let erps = [];
  const partners = [];
  try {
    erps = await loadErps(params);
    for (const entry of erps) {
      // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, each paired as it lands
      const partner = await companyToErp(
        paramsFor(params, entry, erps.length),
        companyId,
        originOf(COMMERCE_EVENTS.companySaved, params, companyId),
        {
          erpCustomerOf: (id) => erpCustomerOf(id, entry.id),
          importRecords: erp.importRecords,
          listWebsites,
          pairCustomer: (id, number) => pairCustomer(id, number, entry.id),
          readCompanyRow,
          websiteSettings: (code) => websiteSettings(code, logger),
        },
      );
      partners.push({ erp: entry, partner });
    }
    const said = `Company ${companyId} is business partner ${partners
      .map(({ erp: entry, partner }) => `${partner.id} in ${entry.name}`)
      .join(", ")}`;
    await recordCompanySave(companyId, savedOf(said, erps, partners), logger);
    return ok(said);
  } catch (error) {
    logger.error(`company ${companyId} not sent: ${error.message}`);
    const failed = {
      ...savedOf(
        `Company ${companyId}: not sent to the ERP: ${error.message}`,
        erps,
        partners,
      ),
      outcome: "failed",
    };
    await recordCompanySave(companyId, failed, logger);
    return internalServerError(error.message);
  }
}

function savedOf(message, erps, partners) {
  return {
    customers: [...new Set(partners.map(({ partner }) => partner.id))],
    erpIds: erps.map((entry) => entry.id),
    message,
    name: partners[0]?.partner.name,
    outcome: "sent",
  };
}

function paramsFor(params, entry, count) {
  if (count === 1 && entry.id === SINGLE_ERP_ID) {
    return params;
  }
  return paramsForErp(params, entry);
}

export { main };
