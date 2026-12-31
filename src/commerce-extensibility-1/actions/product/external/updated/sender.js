import { HTTP_INTERNAL_SERVER_ERROR } from "@adobe/aio-commerce-sdk/core/responses";

import { updateProduct } from "#src/product/commerce-product-api-client";

async function sendData(params, transformed, _preProcessed, logger) {
  try {
    const started = Date.now();
    const response = await updateProduct(params, transformed, (stage) =>
      logger?.info(`${stage} after ${Date.now() - started} ms`),
    );
    logger?.info(
      `PUT products/${transformed.product?.sku} answered after ${Date.now() - started} ms`,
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
