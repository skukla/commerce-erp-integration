import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";

function transformData(data) {
  const product = data.value ?? data;
  return {
    origin: originOf(COMMERCE_EVENTS.productSaved, undefined, product.sku),
    products: [
      {
        listPrice: Number(product.price ?? 0),
        name: product.name || product.sku,
        sku: product.sku,
      },
    ],
  };
}

export { transformData };
