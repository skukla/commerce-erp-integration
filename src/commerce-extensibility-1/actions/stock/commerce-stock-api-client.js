import { getCommerceClient } from "@adobe/aio-commerce-lib-app";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

import { COMMERCE_FETCH_OPTIONS } from "#lib/commerce";

async function updateStock(params, data) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.post("inventory/source-items", {
    json: data,
  });
}

export { updateStock };
