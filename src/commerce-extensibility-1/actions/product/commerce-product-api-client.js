import { getCommerceClient } from "@adobe/aio-commerce-lib-app";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

import { COMMERCE_FETCH_OPTIONS } from "#lib/commerce";

async function createProduct(params, data) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.post("products", {
    json: data,
  });
}

async function updateProduct(params, data, onStage = () => undefined) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  onStage("Commerce client ready");
  return await client.put(`products/${data.product.sku}`, {
    json: data,
  });
}

async function deleteProduct(params, sku) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.delete(`products/${sku}`);
}

export { createProduct, deleteProduct, updateProduct };
