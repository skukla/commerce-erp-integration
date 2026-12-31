import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { recordingErpEvent } from "#lib/erp-event-history";
import { CARD_KEPT, paymentReferenceOf } from "#lib/payment-reference";
import { stringParameters } from "#lib/utils";
import { handlePartMessage } from "#router/part-outcomes";
import {
  addComment,
  cancelOrder,
  getOrder,
  holdOrder,
  unholdOrder,
} from "#src/order/commerce-order-api-client";

const REFUSED =
  "Commerce did not cancel this order because part of it is already invoiced or shipped.";

async function handle(params) {
  const logger = AioLogger("order-external-cancelled", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);
  const orderId = Number(params.data?.orderId ?? params.data?.id);
  if (!Number.isFinite(orderId)) {
    return badRequest("the event carries no orderId");
  }
  try {
    const part = await handlePartMessage(
      params,
      "cancel",
      params.data,
      orderId,
    );
    if (part) {
      return part.matched ? ok(part.message) : badRequest(part.reason);
    }
    const order = await getOrder(params, orderId);
    if (order?.state === "holded") {
      await unholdOrder(params, orderId);
    }
    await cancelOrder(params, orderId);
    const after = await getOrder(params, orderId);
    const erp = params.data.erpNumber
      ? ` (ERP sales order ${params.data.erpNumber})`
      : "";
    const reason =
      typeof params.data.reason === "string" && params.data.reason
        ? `: ${params.data.reason}`
        : "";
    const cancelled = after?.state === "canceled";
    const outcome = cancelled
      ? ""
      : `. ${await holdForStaff(params, orderId, logger, paymentReferenceOf(order?.payment) !== null)}`;
    await addComment(params, orderId, {
      statusHistory: {
        comment: `Canceled in the ERP${erp}${reason}${outcome}`,
        is_customer_notified: 0,
        is_visible_on_front: 0,
      },
    });
    return ok(
      cancelled
        ? "Order canceled successfully"
        : "Commerce kept the order (invoiced or shipped); it is held for a credit memo",
    );
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

async function holdForStaff(params, orderId, logger, paidByCard) {
  let held = true;
  try {
    await holdOrder(params, orderId);
  } catch (error) {
    logger.warn(`order ${orderId} could not be held: ${error.message}`);
    held = false;
  }
  if (paidByCard) {
    return `${CARD_KEPT}. ${held ? "It is On Hold so nothing ships; take it off hold to make the credit memo." : "It could not be put On Hold."}`;
  }
  return `${REFUSED} ${held ? "It is On Hold" : "It could not be put On Hold"}: close the rest with a credit memo.`;
}

const main = recordingErpEvent("cancel", handle);

export { main };
