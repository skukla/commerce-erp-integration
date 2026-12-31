import { erp } from "#lib/erp";

export async function currentProduct(params, sku) {
  const answer = await erp.product(params, sku);
  if (answer.status === 404) {
    return null;
  }
  if (!answer.ok) {
    throw new Error(`The ERP answered ${answer.status} for product ${sku}`);
  }
  return answer.data;
}

export function currentProductEvent(sku, product, changed) {
  const event = { changed: [], sku };
  if (
    changed.includes("name") &&
    typeof product.name === "string" &&
    product.name
  ) {
    event.name = product.name;
    event.changed.push("name");
  }
  if (
    changed.includes("price") &&
    product.type !== "configurable" &&
    Number.isFinite(product.listPrice)
  ) {
    event.price = product.listPrice;
    event.changed.push("price");
  }
  return event;
}

export function currentStockLines(lines, products) {
  const current = [];
  for (const line of lines) {
    const warehouse = products
      .get(line.sku)
      ?.warehouses?.find((w) => w.code === line.source);
    if (!(warehouse && Number.isFinite(warehouse.quantity))) {
      continue;
    }
    current.push({
      outOfStock: warehouse.quantity <= 0,
      quantity: warehouse.quantity,
      sku: line.sku,
      source: line.source,
    });
  }
  return current;
}

export async function currentProducts(
  params,
  lines,
  paramsOfSku = async () => params,
) {
  const skus = [...new Set(lines.map((line) => line.sku))];
  const products = await Promise.all(
    skus.map(async (sku) => {
      const erpParams = await paramsOfSku(sku);
      return erpParams ? currentProduct(erpParams, sku) : null;
    }),
  );
  return new Map(skus.map((sku, index) => [sku, products[index]]));
}
