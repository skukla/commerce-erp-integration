import { commerceClient, readAllPages, skuIn, skuLists } from "#lib/commerce";
import { stockKey } from "#lib/ledger-current";

const NOT_READ = undefined;

export async function priceOf(params, sku) {
  try {
    const client = await commerceClient(params);
    const product = await client
      .get(`products/${encodeURIComponent(sku)}`)
      .json();
    const price = Number(product?.price);
    return Number.isFinite(price) ? price : NOT_READ;
  } catch {
    return NOT_READ;
  }
}

export async function nameOf(params, sku) {
  try {
    const client = await commerceClient(params);
    const product = await client
      .get(`products/${encodeURIComponent(sku)}`)
      .json();
    const name = product?.name;
    return typeof name === "string" && name !== "" ? name : NOT_READ;
  } catch {
    return NOT_READ;
  }
}

export async function quantityOf(params, sku, source) {
  try {
    const client = await commerceClient(params);
    const answer = await client
      .get("inventory/source-items", {
        searchParams: {
          "searchCriteria[filter_groups][0][filters][0][field]": "sku",
          "searchCriteria[filter_groups][0][filters][0][value]": sku,
          "searchCriteria[filter_groups][1][filters][0][field]": "source_code",
          "searchCriteria[filter_groups][1][filters][0][value]": source,
        },
      })
      .json();
    const [row] = answer?.items ?? [];
    if (!row) {
      return NOT_READ;
    }
    const quantity = Number(row.quantity);
    return Number.isFinite(quantity) ? quantity : NOT_READ;
  } catch {
    return NOT_READ;
  }
}

export async function productsNow(params, skus) {
  const client = await commerceClient(params);
  const found = new Map();
  for (const list of skuLists(skus)) {
    // biome-ignore lint/performance/noAwaitInLoops: one search at a time on a slow store
    const products = await readAllPages(client, "products", skuIn(list));
    for (const product of products) {
      const price =
        product.price === null || product.price === undefined
          ? Number.NaN
          : Number(product.price);
      found.set(product.sku, {
        name: product.name,
        ...(Number.isFinite(price) ? { price } : {}),
      });
    }
  }
  return found;
}

export async function quantitiesNow(params, skus) {
  const client = await commerceClient(params);
  const found = new Map();
  for (const list of skuLists(skus)) {
    // biome-ignore lint/performance/noAwaitInLoops: one search at a time on a slow store
    const rows = await readAllPages(
      client,
      "inventory/source-items",
      skuIn(list),
    );
    for (const row of rows) {
      const quantity = Number(row.quantity);
      if (Number.isFinite(quantity)) {
        found.set(stockKey(row.sku, row.source_code), quantity);
      }
    }
  }
  return found;
}
