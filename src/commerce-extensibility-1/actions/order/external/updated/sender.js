import { HTTP_INTERNAL_SERVER_ERROR } from "@adobe/aio-commerce-sdk/core/responses";

import { settingsFor } from "#lib/settings";
import { addComment, getOrder } from "#src/order/commerce-order-api-client";

const BAD_REQUEST = 400;

async function statusFor(params) {
  if (params.data.status !== "confirmed") {
    return;
  }
  const order = await getOrder(params, params.data.id);
  const settings = await settingsFor(order?.store_id);
  return settings.orders_confirm_status || undefined;
}

const refusedStatus = (error) => error.response?.statusCode === BAD_REQUEST;

async function sendData(params, transformed, _preProcessed) {
  try {
    const status = await statusFor(params);
    if (!status) {
      return {
        message: await addComment(params, params.data.id, transformed),
        success: true,
      };
    }
    try {
      const response = await addComment(params, params.data.id, {
        statusHistory: { ...transformed.statusHistory, status },
      });
      return { message: response, success: true };
    } catch (error) {
      if (!refusedStatus(error)) {
        throw error;
      }
      await addComment(params, params.data.id, transformed);
      return {
        message: `Commerce did not take status "${status}" on this order (${error.message}); the note was added without it.`,
        success: true,
      };
    }
  } catch (error) {
    return {
      message: error.message,
      statusCode: error.response?.statusCode || HTTP_INTERNAL_SERVER_ERROR,
      success: false,
    };
  }
}

export { sendData };
