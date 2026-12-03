import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import {
  listSources,
  productAttributes,
  skusForProductIds,
  transferAllStock,
  transferSomeStock,
  warehousesOfSku,
  websiteCodesOf,
} from "#lib/commerce";
import { erp } from "#lib/erp";
import { loadErps } from "#lib/erps";
import { moveProblem, moveStock, productsProblem } from "#lib/move-stock";
import { offeredWarehouses } from "#lib/offered-warehouses";
import { ownershipReaders } from "#lib/ownership-readers";
import { ownsSku } from "#lib/structure";
import { readPayload } from "#lib/webhook";
import { ownerWithParams, paramsOfErp } from "#router/erp-params";

/**
 * With several ERPs, the warehouses to offer for the selected products (lib/offered-warehouses.js).
 * Who owns them is read in one search for all of them, as a price publish does.
 */
function offeredFor(params, request) {
  const readers = ownershipReaders();
  return offeredWarehouses(params, request, {
    healthOf: (entry) =>
      erp.health(paramsOfErp(params, request.erps, entry.id)),
    ownerOf: ownerWithParams(request.erps, (p, sku, settings) =>
      ownsSku(p, sku, settings, readers),
    ),
    skusForProductIds: async (p, ids) => {
      const skus = await skusForProductIds(p, ids);
      readers.expect(skus);
      return skus;
    },
  });
}

/**
 * The product grid's "Move stock between <ERP> warehouses" (lib/move-stock.js).
 * GET[?productIds=1,2]: the inventory sources to choose from and the ERP's name, `{ erpName,
 *   sources: [{ code, name }] }`. With several ERPs also `erpNames`, every ERP a move may go to;
 *   and, for the products named, only the sources their owning ERP may use, with those ERPs'
 *   names as `owners`.
 * POST { productIds, from, to, quantity? }: move the stock in Commerce, then tell the ERP (with
 * several ERPs, each product's owner; the answer's `told` says which ERP got which products and
 * `untold` the products no one ERP owns, which no ERP was told).
 */
async function main(params) {
  const logger = AioLogger("erp-move-stock", {
    level: params.LOG_LEVEL || "info",
  });
  const method = String(params.__ow_method || "get").toLowerCase();
  try {
    if (method === "get") {
      const productIds = params.productIds
        ? String(params.productIds).split(",")
        : null;
      const unreadable = productIds && productsProblem(productIds);
      if (unreadable) {
        return badRequest(unreadable);
      }
      const [names, erps] = await Promise.all([
        listSources(params),
        loadErps(params),
      ]);
      const sources = [...names].map(([code, name]) => ({ code, name }));
      return ok({
        body: {
          erpName: params.ERP_DISPLAY_NAME || "the ERP",
          // Several ERPs: a move goes to each product's owner, so the page names them all.
          ...(erps.length > 1 ? { erpNames: erps.map((e) => e.name) } : {}),
          sources,
          ...(erps.length > 1 && productIds
            ? await offeredFor(params, { erps, productIds, sources })
            : {}),
        },
      });
    }
    if (method !== "post") {
      return badRequest(`move-stock does not answer ${method.toUpperCase()}`);
    }
    const request = readPayload(params);
    const problem = moveProblem(request);
    if (problem) {
      return badRequest(problem);
    }
    const result = await moveStock(params, request, {
      importStock: erp.importRecords,
      // Several ERPs: each product's stock goes to the ERP that owns it.
      ownerOf: ownerWithParams(await loadErps(params), (p, sku, settings) =>
        ownsSku(p, sku, settings, { productAttributes, websiteCodesOf }),
      ),
      skusForProductIds,
      transferAll: transferAllStock,
      transferSome: transferSomeStock,
      warehousesOfSku,
    });
    logger.info(
      `moved ${result.moved.length} products from ${request.from} to ${request.to}`,
    );
    return ok({ body: result });
  } catch (error) {
    logger.error(`move-stock failed: ${error.message}`);
    return internalServerError(error.message);
  }
}

export { main };
