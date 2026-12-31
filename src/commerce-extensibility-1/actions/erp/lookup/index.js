import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { paramsForErp } from "#adapters/contract";
import {
  getCompany,
  getCompanyCredit,
  getProduct,
  productAttributes,
  sourceCodesOf,
  websiteCodesOf,
} from "#lib/commerce";
import { findCompaniesByName } from "#lib/commerce-admin-reads";
import { erp } from "#lib/erp";
import { loadErps } from "#lib/erps";
import { erpCustomerOf } from "#lib/key-map";
import { companyLookup, productLookup } from "#lib/lookup";
import { ownsSku } from "#lib/structure";
import { ownersOf } from "#router/ownership";

const SKU = /^[A-Za-z0-9 _./-]{1,64}$/u;
const COMPANY_ID = /^\d{1,12}$/u;
const COMPANY_NAME = /^[\p{L}\p{N} &.,'()-]{1,100}$/u;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;
const ERP_TIMEOUT_MS = 5000;

function notFoundAsNull(error) {
  if (error.response?.status === NOT_FOUND) {
    return null;
  }
  throw error;
}

function erpRecord(answer, what) {
  if (answer.ok) {
    return answer.data;
  }
  if (answer.status >= SERVER_ERROR) {
    throw new Error(`the ERP answered ${answer.status} for ${what}`);
  }
  return null;
}

async function lookupSku(params, sku) {
  const [commerce, sourceCodes, answer] = await Promise.all([
    getProduct(params, sku),
    sourceCodesOf(params, sku).catch(() => []),
    erp.product(params, sku, ERP_TIMEOUT_MS),
  ]);
  return productLookup({
    commerce,
    erp: erpRecord(answer, `product ${sku}`),
    sku,
    sourceCodes,
  });
}

async function erpCustomerRow(companyId) {
  const paired = await erpCustomerOf(companyId);
  return paired ? { id: paired } : null;
}

async function lookupCompany(params, companyId) {
  const [commerce, credit, match] = await Promise.all([
    getCompany(params, companyId).catch(notFoundAsNull),
    getCompanyCredit(params, companyId).catch(notFoundAsNull),
    erpCustomerRow(companyId),
  ]);
  const document = match
    ? erpRecord(
        await erp.partner(params, match.id, ERP_TIMEOUT_MS),
        `partner ${match.id}`,
      )
    : null;
  return companyLookup({
    commerce,
    companyId,
    credit,
    erp: document ?? match ?? null,
  });
}

async function lookupSkuGoneFromCommerce(params, sku, erps) {
  const records = await Promise.all(
    erps.map(async (entry) =>
      erpRecord(
        await erp.product(paramsForErp(params, entry), sku, ERP_TIMEOUT_MS),
        `product ${sku} in ${entry.name}`,
      ),
    ),
  );
  const holders = erps.filter((_, i) => records[i]);
  const owner = holders.length === 1 ? holders[0] : null;
  return {
    ...productLookup({
      commerce: null,
      erp: owner ? records[erps.indexOf(owner)] : null,
      sku,
    }),
    owner: owner ? { id: owner.id, name: owner.name } : null,
    owners: holders.map((entry) => entry.id),
  };
}

async function lookupSkuAcross(params, sku, erps) {
  const commerce = await getProduct(params, sku);
  if (!commerce) {
    return lookupSkuGoneFromCommerce(params, sku, erps);
  }
  const owners = await ownersOf(params, sku, erps, (p, s, settings) =>
    ownsSku(p, s, settings, { productAttributes, websiteCodesOf }),
  );
  const owner =
    owners.length === 1 ? erps.find((e) => e.id === owners[0]) : null;
  const [sourceCodes, answer] = await Promise.all([
    sourceCodesOf(params, sku).catch(() => []),
    owner
      ? erp.product(paramsForErp(params, owner), sku, ERP_TIMEOUT_MS)
      : { ok: false, status: NOT_FOUND },
  ]);
  return {
    ...productLookup({
      commerce,
      erp: erpRecord(answer, `product ${sku}`),
      sku,
      sourceCodes,
    }),
    owner: owner ? { id: owner.id, name: owner.name } : null,
    owners,
  };
}

async function lookupCompanyAcross(params, companyId, erps) {
  const [commerce, credit] = await Promise.all([
    getCompany(params, companyId).catch(notFoundAsNull),
    getCompanyCredit(params, companyId).catch(notFoundAsNull),
  ]);
  const perErp = await Promise.all(
    erps.map(async (entry) => {
      const paired = await erpCustomerOf(companyId, entry.id);
      const document = paired
        ? erpRecord(
            await erp.partner(
              paramsForErp(params, entry),
              paired,
              ERP_TIMEOUT_MS,
            ),
            `partner ${paired} in ${entry.name}`,
          )
        : null;
      return {
        erpId: entry.id,
        erpName: entry.name,
        ...companyLookup({
          commerce,
          companyId,
          credit,
          erp: document ?? (paired ? { id: paired } : null),
        }),
      };
    }),
  );
  return { erps: perErp, key: companyId, kind: "company" };
}

async function main(params) {
  const logger = AioLogger("erp-lookup", { level: params.LOG_LEVEL || "info" });
  try {
    if (params.sku !== undefined) {
      const sku = String(params.sku).trim();
      if (!SKU.test(sku)) {
        return badRequest("Name the product to look up by its SKU.");
      }
      const erps = await loadErps(params);
      return ok({
        body:
          erps.length > 1
            ? await lookupSkuAcross(params, sku, erps)
            : await lookupSku(params, sku),
      });
    }
    if (params.company !== undefined) {
      const companyId = String(params.company).trim();
      if (!COMPANY_ID.test(companyId)) {
        return badRequest("Name the company to look up by its Commerce id.");
      }
      const erps = await loadErps(params);
      return ok({
        body:
          erps.length > 1
            ? await lookupCompanyAcross(params, companyId, erps)
            : await lookupCompany(params, companyId),
      });
    }
    if (params.companyName !== undefined) {
      const name = String(params.companyName).trim();
      if (!COMPANY_NAME.test(name)) {
        return badRequest("Name the company to find by a part of its name.");
      }
      return ok({
        body: {
          kind: "companies",
          matches: await findCompaniesByName(params, name),
        },
      });
    }
    return badRequest("Name a sku or a company to look up.");
  } catch (error) {
    logger.error(`lookup failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
