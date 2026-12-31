import {
  badRequest,
  internalServerError,
  ok,
} from "@adobe/aio-commerce-sdk/core/responses";
import AioLogger from "@adobe/aio-lib-core-logging";

import { erp } from "#lib/erp";
import { recordingErpEvent } from "#lib/erp-event-history";
import { stringParameters } from "#lib/utils";
import { setWholeOrderHold } from "#router/combined-status";
import { handlePartMessage } from "#router/part-outcomes";
import { addComment } from "#src/order/commerce-order-api-client";

function readEvent(data) {
  const orderId = Number(data.orderId ?? data.id);
  if (!Number.isFinite(orderId)) {
    return { event: null, refusal: "the event carries no orderId" };
  }
  if (typeof data.held !== "boolean") {
    return { event: null, refusal: "the event carries no held flag" };
  }
  if (typeof data.erpNumber !== "string" || !data.erpNumber) {
    return { event: null, refusal: "the event carries no erpNumber" };
  }
  return {
    event: {
      erpNumber: data.erpNumber,
      held: data.held,
      orderId,
      reason: data.reason,
    },
    refusal: null,
  };
}

async function ownErpDisagrees(params, event) {
  const own = await erp.order(params, event.erpNumber);
  if (!own.ok) {
    return `sales order ${event.erpNumber} is not this ERP's (the ERP answered ${own.status})`;
  }
  const holds = own.data?.creditStatus === "held";
  if (holds !== event.held) {
    return `the ERP ${holds ? "holds" : "does not hold"} sales order ${event.erpNumber}; the event says ${event.held ? "held" : "released"}`;
  }
  return null;
}

async function apply(params, event) {
  const erpNote = ` (ERP sales order ${event.erpNumber})`;
  await setWholeOrderHold(params, event.orderId, event.held);
  const reason =
    typeof event.reason === "string" && event.reason ? `: ${event.reason}` : "";
  await addComment(params, event.orderId, {
    statusHistory: {
      comment: event.held
        ? `On credit hold in the ERP${erpNote}${reason}`
        : `Credit hold released in the ERP${erpNote}`,
      is_customer_notified: 0,
      is_visible_on_front: 0,
    },
  });
  return event.held ? "Order put on hold" : "Order taken off hold";
}

async function handle(params) {
  const logger = AioLogger("order-external-hold", {
    level: params.LOG_LEVEL || "info",
  });
  logger.info("Start processing request");
  logger.debug(`Received params: ${stringParameters(params)}`);
  const { event, refusal } = readEvent(params.data ?? {});
  if (typeof refusal === "string") {
    return badRequest(refusal);
  }
  try {
    const part = await handlePartMessage(
      params,
      "hold",
      params.data,
      event.orderId,
    );
    if (part) {
      return part.matched ? ok(part.message) : badRequest(part.reason);
    }
    const disagreement = await ownErpDisagrees(params, event);
    if (disagreement) {
      return badRequest(disagreement);
    }
    return ok(await apply(params, event));
  } catch (error) {
    logger.error(`Error processing the request: ${error.message}`);
    return internalServerError(error.message);
  }
}

const main = recordingErpEvent("hold", handle);

export { main };
