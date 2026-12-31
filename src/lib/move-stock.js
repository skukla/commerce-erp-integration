import { ORIGIN_SYSTEM } from "#lib/commerce-events";

export const MOVE_ORIGIN = {
  document: "stock moved between warehouses",
  system: ORIGIN_SYSTEM,
};

const SOURCE_CODE = /^[a-z0-9_-]{1,64}$/u;
const PRODUCT_ID = /^\d{1,12}$/u;
const MAX_PRODUCTS = 500;

export function productsProblem(productIds) {
  if (!Array.isArray(productIds) || productIds.length === 0) {
    return "Select the products to move in the product grid.";
  }
  if (productIds.length > MAX_PRODUCTS) {
    return `Move at most ${MAX_PRODUCTS} products at a time.`;
  }
  if (!productIds.every((id) => PRODUCT_ID.test(String(id)))) {
    return "Product ids are numbers.";
  }
  return null;
}

export function moveProblem(request) {
  const { productIds, from, to, quantity } = request ?? {};
  const problem = productsProblem(productIds);
  if (problem) {
    return problem;
  }
  if (!(SOURCE_CODE.test(String(from)) && SOURCE_CODE.test(String(to)))) {
    return "Name the warehouse to move from and the one to move to.";
  }
  if (from === to) {
    return "The two warehouses must differ.";
  }
  if (
    quantity !== undefined &&
    quantity !== null &&
    !(Number.isInteger(quantity) && quantity > 0)
  ) {
    return "A quantity is a whole number above zero, or none to move all of it.";
  }
  return null;
}

async function stockByErp(params, stock, ownerOf, untold) {
  if (!ownerOf) {
    return [{ name: null, params, stock }];
  }
  const groups = new Map();
  for (const entry of stock) {
    // biome-ignore lint/performance/noAwaitInLoops: one ownership read per product, in order
    const owner = await ownerOf(params, entry.sku);
    if (!owner) {
      untold.push(entry.sku);
      continue;
    }
    const group = groups.get(owner.id) ?? { ...owner, stock: [] };
    group.stock.push(entry);
    groups.set(owner.id, group);
  }
  return [...groups.values()];
}

export async function moveStock(params, request, deps) {
  const skus = await deps.skusForProductIds(params, request.productIds);
  if (skus.length === 0) {
    throw new Error("None of the selected products was found in Commerce.");
  }
  if (request.quantity) {
    await deps.transferSome(
      params,
      skus.map((sku) => ({ qty: request.quantity, sku })),
      request.from,
      request.to,
    );
  } else {
    await deps.transferAll(params, skus, request.from, request.to);
  }
  const stock = [];
  for (const sku of skus) {
    // biome-ignore lint/performance/noAwaitInLoops: one read per product, a few hundred at most, in order
    stock.push({ sku, warehouses: await deps.warehousesOfSku(params, sku) });
  }
  const refused = [];
  const untold = [];
  const groups = await stockByErp(params, stock, deps.ownerOf, untold);
  for (const group of groups) {
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, few ERPs
    const answer = await deps.importStock(group.params, {
      origin: MOVE_ORIGIN,
      stock: group.stock,
    });
    if (!answer.ok) {
      refused.push(
        `${group.name ?? "the ERP"} answered ${answer.status}: ${answer.data?.errorMessage || "no reason given"}`,
      );
    }
  }
  if (refused.length > 0) {
    throw new Error(`Moved in Commerce, but ${refused.join("; ")}`);
  }
  if (!deps.ownerOf) {
    return { erp: "updated", moved: skus };
  }
  return {
    erp: "updated",
    moved: skus,
    told: groups.map((g) => ({
      name: g.name,
      skus: g.stock.map((e) => e.sku),
    })),
    untold,
  };
}
