import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";
import { discountOf, linesTotal, shippingOf } from "#lib/order-amounts";
import { paymentReferenceOf } from "#lib/payment-reference";
import {
  OWNS,
  orderPrefix,
  ownershipFilter,
  salesOrgOf,
  withPrefix,
} from "#lib/structure";

const ERP_TIMEOUT_MS = 20_000;
const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;
const UNAVAILABLE = 503;
const BAD_REQUEST = 400;

export function isNewOrder(order) {
  if (typeof order._isNew === "boolean") {
    return order._isNew;
  }
  return (
    Boolean(order.created_at) &&
    Date.parse(order.created_at) === Date.parse(order.updated_at)
  );
}

function shippingFor(order, shared, share) {
  if (!shared) {
    const total = Number(order.base_grand_total ?? 0);
    const shipping = shippingOf(order);
    return Number.isFinite(total)
      ? Math.max(0, Math.min(shipping, total))
      : shipping;
  }
  return Math.max(0, Number(share) || 0);
}

export function erpOrderFrom(order, settings = {}, { shared, shipping } = {}) {
  const rawItems = order.items ?? [];
  const items = Array.isArray(rawItems) ? rawItems : Object.values(rawItems);
  const parents = items.filter((item) => !item.parent_item_id && item.sku);
  const charge = shippingFor(order, shared, shipping);
  return {
    currency: order.base_currency_code || "USD",
    lines: parents.map((item) => ({
      customerLineReference:
        item.item_id === undefined || item.item_id === null
          ? null
          : String(item.item_id),
      ...(discountOf(item) > 0 ? { discount: discountOf(item) } : {}),
      price: Number(item.base_price ?? item.price ?? 0),
      qty: Number(item.qty_ordered ?? item.qty ?? 1),
      sku: item.sku,
    })),
    origin: originOf(COMMERCE_EVENTS.orderSaved, undefined, order.increment_id),
    purchaseOrderByCustomer: String(order.increment_id),
    ...salesOrgOf(settings),
    shipping: charge,
    total: shared
      ? Math.round((linesTotal(parents) + charge) * 100) / 100
      : Number(order.base_grand_total ?? 0),
  };
}

function paymentFor(request, found, shared) {
  const payment = paymentReferenceOf(
    found.payment,
    shared ? request.total : undefined,
  );
  return payment ? { payment } : {};
}

async function hasOwnedLine(params, order, settings, deps) {
  if (ownershipFilter(settings).mode === OWNS.ALL || !deps.ownsSku) {
    return true;
  }
  const rawItems = order.items ?? [];
  const items = Array.isArray(rawItems) ? rawItems : Object.values(rawItems);
  const skus = items
    .filter((item) => !item.parent_item_id && item.sku)
    .map((item) => item.sku);
  for (const sku of skus) {
    // biome-ignore lint/performance/noAwaitInLoops: a few lines, each one read
    if (await deps.ownsSku(params, sku, settings)) {
      return true;
    }
  }
  return false;
}

async function erpCustomerFor(commerceCompanyId, order, deps, erpId) {
  if (!deps.erpCustomerOf || commerceCompanyId === null) {
    return null;
  }
  try {
    return await (erpId
      ? deps.erpCustomerOf(commerceCompanyId, erpId)
      : deps.erpCustomerOf(commerceCompanyId));
  } catch (error) {
    deps.logger?.warn(
      `order ${order.increment_id}: key map not read: ${error.message}`,
    );
    return null;
  }
}

async function companyOf(params, order, deps) {
  const customerId = order.customer_id;
  if (!deps.companyIdOf || customerId === undefined || customerId === null) {
    return null;
  }
  try {
    return await deps.companyIdOf(params, customerId);
  } catch (error) {
    deps.logger?.warn(
      `order ${order.increment_id}: company of customer ${customerId} not read: ${error.message}`,
    );
    return null;
  }
}

const canRetry = (status) =>
  status === undefined ||
  status === TOO_MANY_REQUESTS ||
  status >= SERVER_ERROR;

const result = (outcome, statusCode, message) => ({
  message,
  outcome,
  statusCode,
});

function withoutNumber(order) {
  if (order?.ext_order_id) {
    return result("skipped", 200, "the save that wrote the ERP number back.");
  }
  const fields = Object.keys(order ?? {}).join(", ") || "none";
  return result(
    "dropped",
    BAD_REQUEST,
    `The event carries no order number (fields: ${fields}).`,
  );
}

async function readyToSend(params, order, deps, shared) {
  if (!order?.increment_id) {
    return { stop: withoutNumber(order) };
  }
  const label = `order ${order.increment_id}`;
  if (order.ext_order_id && !shared) {
    return {
      stop: result(
        "skipped",
        200,
        `${label} already has ERP number ${order.ext_order_id}.`,
      ),
    };
  }
  const settings = await deps.settingsFor(order.store_id, deps.logger);
  if (!settings.orders_send) {
    return {
      stop: result(
        "skipped",
        200,
        `${label}: sending orders to the ERP is off for its website.`,
      ),
    };
  }
  if (!(shared || (await hasOwnedLine(params, order, settings, deps)))) {
    return {
      stop: result(
        "skipped",
        200,
        `no line of ${label} belongs to this ERP (${ownershipFilter(settings).describe})`,
      ),
    };
  }
  const found = await deps.findOrder(params, order.increment_id);
  if (!found) {
    return {
      stop: result(
        "held",
        UNAVAILABLE,
        `${label} is not readable in Commerce yet.`,
      ),
    };
  }
  if (found.extOrderId && !shared) {
    return {
      stop: result(
        "skipped",
        200,
        `${label} already has ERP number ${found.extOrderId}.`,
      ),
    };
  }
  return { found, label, settings };
}

async function partTaken(params, found, label, erpName, number, deps) {
  await deps
    .addNote(
      params,
      found.entityId,
      `Created in ${erpName} as sales order ${number}`,
    )
    .catch((error) =>
      deps.logger?.warn(`${label}: note not added: ${error.message}`),
    );
  return {
    ...result(
      "sent",
      200,
      `${label}: ${erpName} took its part as sales order ${number}.`,
    ),
    erpNumber: number,
  };
}

export async function sendOrderToErp(params, order, deps, options = {}) {
  const shared = options.shared === true;
  const ready = await readyToSend(params, order, deps, shared);
  if ("stop" in ready) {
    return ready.stop;
  }
  const { found, label, settings } = ready;

  const commerceCompanyId = await companyOf(params, order, deps);
  const partnerId = await erpCustomerFor(
    commerceCompanyId,
    order,
    deps,
    options.erpId,
  );
  const erpName = params?.ERP_DISPLAY_NAME || "the ERP";
  await deps.recordProgress?.(order, {
    message: `${label} is being sent to ${erpName}.`,
    outcome: "sending",
  });
  await deps
    .addNote(
      params,
      found.entityId,
      `Sent to ${erpName}, waiting for confirmation`,
    )
    .catch((error) =>
      deps.logger?.warn(`${label}: note not added: ${error.message}`),
    );
  const request = erpOrderFrom(order, settings, {
    shared,
    shipping: options.shipping,
  });
  let res;
  try {
    res = await deps.erp.createOrder(
      params,
      {
        ...request,
        ...paymentFor(request, found, shared),
        ...(partnerId ? { partnerId } : {}),
        origin: originOf(
          COMMERCE_EVENTS.orderSaved,
          params,
          order.increment_id,
        ),
      },
      ERP_TIMEOUT_MS,
    );
  } catch (error) {
    res = { error: error.message };
  }
  const number = res?.ok ? res.data?.number : undefined;
  if (number && shared) {
    return partTaken(params, found, label, erpName, number, deps);
  }
  if (number) {
    await deps.recordProgress?.(order, {
      erpNumber: number,
      message: `${label} is ERP sales order ${number}; writing the number back to Commerce.`,
      outcome: "sending",
    });
    try {
      await deps.setExtOrderId(
        params,
        found.entityId,
        withPrefix(number, orderPrefix(settings, params)),
      );
    } catch (error) {
      return {
        ...result(
          "failed",
          UNAVAILABLE,
          `${label} is ERP sales order ${number}, but writing the number back to Commerce failed: ${error.message}`,
        ),
        erpNumber: number,
      };
    }
    await deps
      .addNote(
        params,
        found.entityId,
        `Created in ${erpName} as sales order ${number}`,
      )
      .catch((error) =>
        deps.logger?.warn(`${label}: note not added: ${error.message}`),
      );
    return {
      ...result("sent", 200, `${label} is ERP sales order ${number}.`),
      erpNumber: number,
    };
  }

  const reason =
    res?.error || res?.data?.errorMessage || `the ERP answered ${res?.status}`;
  if (!canRetry(res?.status)) {
    return result(
      "dropped",
      BAD_REQUEST,
      `${label} was refused by the ERP: ${reason}`,
    );
  }
  if (settings.orders_hold_offline) {
    return result(
      "held",
      UNAVAILABLE,
      `${label} is waiting for the ERP (${reason}).`,
    );
  }
  return result(
    "dropped",
    BAD_REQUEST,
    `${label} was not sent (${reason}); holding orders is off for its website.`,
  );
}

const NOT_FOUND = 404;

export async function retryOrderToErp(params, incrementId, deps) {
  const order = await deps.getOrder(params, incrementId);
  if (!order) {
    return {
      message: `Commerce has no order ${incrementId}.`,
      outcome: "dropped",
      statusCode: NOT_FOUND,
    };
  }
  const send = deps.send ?? sendOrderToErp;
  return send(params, { ...order, _isNew: true }, deps);
}
