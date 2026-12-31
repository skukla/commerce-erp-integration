import { HTTP_INTERNAL_SERVER_ERROR } from "@adobe/aio-commerce-sdk/core/responses";

import { createShipment } from "#src/order/commerce-shipment-api-client";

async function sendData(params, transformed, _preProcessed) {
  try {
    const response = await createShipment(
      params,
      params.data.orderId,
      transformed,
    );
    return {
      message: response,
      success: true,
    };
  } catch (error) {
    return {
      message: error.message,
      statusCode: error.response?.statusCode || HTTP_INTERNAL_SERVER_ERROR,
      success: false,
    };
  }
}

export { sendData };
