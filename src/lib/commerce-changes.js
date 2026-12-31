import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";
import { eventErpId, loadErps } from "#lib/erps";
import { sentToErp } from "#lib/own-writes";
import { orderPrefix, splitExtOrderId } from "#lib/structure";

const OK = 200;
const BAD_REQUEST = 400;
const UNAVAILABLE = 503;

const answer = (outcome, statusCode, message) => ({
  message,
  outcome,
  statusCode,
});

const not = (result) => ({ answer: result, number: null, order: null });

export async function mine(params, extOrderId, deps) {
  const { prefix, number } = splitExtOrderId(extOrderId);
  if (!number) {
    return not(
      answer(
        "skipped",
        OK,
        "the order carries no ERP number; not this ERP's, or never sent",
      ),
    );
  }
  if (prefix && deps.settingsFor) {
    const ours = orderPrefix(await deps.settingsFor(null), params);
    if (prefix !== ours) {
      return not(
        answer(
          "skipped",
          OK,
          `sales order ${extOrderId} is another ERP's (prefix ${prefix}; this pair's is ${ours})`,
        ),
      );
    }
  }
  return askErp(params, number, deps);
}

export async function askErp(params, number, deps) {
  const own = await deps.erp.order(params, number);
  if (own.ok) {
    return { answer: null, number, order: own.data };
  }
  if (own.status === 404) {
    return not(
      answer("skipped", OK, `sales order ${number} is not this ERP's`),
    );
  }
  return not(
    answer(
      "held",
      UNAVAILABLE,
      `the ERP answered ${own.status} for sales order ${number}`,
    ),
  );
}

async function tellErp(params, deps, change, send) {
  const erpId = deps.erpId ?? eventErpId(deps.erps ?? (await loadErps(params)));
  return sentToErp({ ...change, erpId }, send);
}

function fromErp(res, label, done) {
  if (res.ok) {
    return answer("sent", OK, `${label}: ${done}`);
  }
  const reason = res.data?.errorMessage || `the ERP answered ${res.status}`;
  if (res.status >= 500 || res.status === 429) {
    return answer(
      "held",
      UNAVAILABLE,
      `${label} is waiting for the ERP (${reason})`,
    );
  }
  return answer(
    "dropped",
    BAD_REQUEST,
    `${label} was refused by the ERP: ${reason}`,
  );
}

export async function shipmentFromCommerce(params, shipment, deps) {
  const orderId = Number(shipment?.order_id);
  const shipmentId = shipment?.entity_id;
  if (
    !Number.isFinite(orderId) ||
    shipmentId === undefined ||
    shipmentId === null
  ) {
    return answer(
      "dropped",
      BAD_REQUEST,
      "the shipment event carries no order_id or entity_id",
    );
  }
  const order = await deps.getOrder(params, orderId);
  if (!order) {
    return answer(
      "held",
      UNAVAILABLE,
      `Commerce order ${orderId} is not readable yet`,
    );
  }
  const own = await mine(params, order.ext_order_id, deps);
  if (own.answer !== null) {
    return own.answer;
  }
  const items = (
    Array.isArray(shipment.items)
      ? shipment.items
      : Object.values(shipment.items ?? {})
  )
    .filter((item) => item && item.order_item_id !== undefined)
    .map((item) => ({
      customerLineReference: String(item.order_item_id),
      qty: Number(item.qty),
    }));
  const res = await tellErp(
    params,
    deps,
    { kind: "shipment", lines: items, salesOrder: own.number },
    () =>
      deps.erp.fromCommerce.ship(params, own.number, {
        externalReference: String(shipmentId),
        lines: items,
        origin: originOf(
          COMMERCE_EVENTS.shipmentSaved,
          params,
          shipment.increment_id ?? shipmentId,
        ),
        warehouse: shipment.extension_attributes?.source_code ?? null,
      }),
  );
  return fromErp(
    res,
    `Commerce shipment ${shipment.increment_id ?? shipmentId}`,
    `recorded on sales order ${own.number}`,
  );
}

export async function invoiceFromCommerce(params, invoice, deps) {
  const orderId = Number(invoice?.order_id);
  if (!Number.isFinite(orderId)) {
    return answer(
      "dropped",
      BAD_REQUEST,
      "the invoice event carries no order_id",
    );
  }
  const order = await deps.getOrder(params, orderId);
  if (!order) {
    return answer(
      "held",
      UNAVAILABLE,
      `Commerce order ${orderId} is not readable yet`,
    );
  }
  const own = await mine(params, order.ext_order_id, deps);
  if (own.answer !== null) {
    return own.answer;
  }
  const res = await tellErp(
    params,
    deps,
    { kind: "invoice", salesOrder: own.number },
    () =>
      deps.erp.fromCommerce.invoice(params, own.number, {
        externalReference:
          invoice.entity_id === undefined || invoice.entity_id === null
            ? null
            : String(invoice.entity_id),
        origin: originOf(
          COMMERCE_EVENTS.invoiceSaved,
          params,
          invoice.increment_id ?? invoice.entity_id,
        ),
      }),
  );
  return fromErp(
    res,
    `Commerce invoice ${invoice.increment_id ?? invoice.entity_id}`,
    `recorded on sales order ${own.number}`,
  );
}

const CANCELED = "canceled";
const HOLDED = "holded";

const CANCELED_HERE = "Canceled in the web shop";
const HELD_HERE = "Put on hold in the web shop";

export async function orderChangeFromCommerce(params, order, deps) {
  if (order?._isNew === true) {
    return answer(
      "skipped",
      OK,
      "a new order is the order send's, not a change",
    );
  }
  const own = await mine(params, order?.ext_order_id, deps);
  if (own.answer !== null) {
    return own.answer;
  }
  return changeOnErpOrder(params, order, own, deps);
}

export async function changeOnErpOrder(params, order, own, deps) {
  const label = `Commerce order ${order.increment_id ?? own.number}`;
  const origin = originOf(
    COMMERCE_EVENTS.orderSaved,
    params,
    order.increment_id,
  );
  if (order.state === CANCELED) {
    if (own.order.header === "canceled") {
      return answer(
        "skipped",
        OK,
        `${label}: the ERP already shows it canceled`,
      );
    }
    const res = await tellErp(
      params,
      deps,
      { kind: "cancel", salesOrder: own.number },
      () =>
        deps.erp.fromCommerce.cancel(params, own.number, {
          origin,
          reason: CANCELED_HERE,
        }),
    );
    return fromErp(res, label, `canceled on sales order ${own.number}`);
  }
  if (order.state === HOLDED) {
    if (own.order.creditStatus === "held") {
      return answer("skipped", OK, `${label}: the ERP already holds it`);
    }
    const res = await tellErp(
      params,
      deps,
      { kind: "hold", salesOrder: own.number },
      () =>
        deps.erp.fromCommerce.hold(params, own.number, {
          origin,
          reason: HELD_HERE,
        }),
    );
    return fromErp(res, label, `held on sales order ${own.number}`);
  }
  if (
    own.order.creditStatus === "held" &&
    own.order.creditReason === HELD_HERE
  ) {
    const res = await tellErp(
      params,
      deps,
      { kind: "release", salesOrder: own.number },
      () => deps.erp.fromCommerce.release(params, own.number, { origin }),
    );
    return fromErp(res, label, `released on sales order ${own.number}`);
  }
  return answer(
    "skipped",
    OK,
    `${label}: a save the ERP has nothing to do for (state ${order.state ?? "unknown"})`,
  );
}
