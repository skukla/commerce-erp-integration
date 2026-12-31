import { getCommerceClient } from "@adobe/aio-commerce-lib-app";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

import { COMMERCE_FETCH_OPTIONS } from "#lib/commerce";

async function createShipment(params, orderId, data) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.post(`order/${orderId}/ship`, {
    json: data,
  });
}

async function updateShipment(params, data) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.post("shipment", {
    json: data,
  });
}

export { createShipment, updateShipment };
