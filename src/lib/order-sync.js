/*
 * A Commerce order into the ERP, from Commerce's order save event
 * (`observer.sales_order_save_commit_after`), the way Adobe's integration starter kit
 * sends orders: after the order is saved, not while the shopper waits.
 *
 * The event carries the order's increment id but not its entity id, so the order is looked
 * up, created in the ERP, and the ERP's number written back as `ext_order_id`. That save
 * raises the event again; an order that already has a number is skipped.
 *
 * Whether the order is "new" is NOT decided by Commerce's `_isNew` flag. An order placed
 * through the REST cart (`PUT carts/{id}/order`) is saved more than once while it is placed,
 * and the commit event Commerce sends carries `_isNew: false` (measured 2026-09-25 on
 * ACCS: order 3000000005 arrived with the flag false and was skipped, so the ERP never saw
 * it). What decides is whether the ERP already has the order: the event's `ext_order_id`,
 * or the number on the Commerce record. The ERP's create is idempotent on the Commerce
 * order id, so a second save before the number is written back cannot double-create.
 *
 * I/O Events retries a delivery answered with a 5xx (at 1, 2, 4 and 8 minutes, then every
 * 15 minutes, for up to a day) and drops one answered with a 4xx. So when the ERP cannot
 * take the order, the website's "Hold orders while the ERP is offline" setting decides
 * which of the two this answers. The ERP returns the same number for a repeated order, so a
 * repeated delivery creates nothing twice.
 */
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

/**
 * A new order by Commerce's own account: its `_isNew` flag, else equal created and updated
 * times. Kept as a description for readers; `sendOrderToErp` no longer gates on it, because
 * the flag is false on an order placed through the REST cart.
 */
export function isNewOrder(order) {
  if (typeof order._isNew === "boolean") {
    return order._isNew;
  }
  return (
    Boolean(order.created_at) &&
    Date.parse(order.created_at) === Date.parse(order.updated_at)
  );
}

/**
 * The shipping an ERP is sent (AB-81; the ERP's contract version 25): the whole order's for an
 * order one ERP takes, else the share the router gave this part (src/router/route-order.js).
 * Measured live in October 2026: a part carried none, so its invoice and payment left the
 * buyer's company short by the shipping it was charged.
 *
 * A whole order's total is its grand total, which store credit, a gift card or reward points
 * bring down, so the shipping can be more than it. The ERP refuses shipping beyond the total
 * (contract version 25), and a refused order would be dropped, so a whole order's shipping is
 * never sent above its grand total.
 */
function shippingFor(order, shared, share) {
  if (!shared) {
    // The same figure erpOrderFrom sends as the total.
    const total = Number(order.base_grand_total ?? 0);
    const shipping = shippingOf(order);
    return Number.isFinite(total)
      ? Math.max(0, Math.min(shipping, total))
      : shipping;
  }
  return Math.max(0, Number(share) || 0);
}

/**
 * The ERP's order request for a Commerce order. The website's settings
 * name the sales organization the order belongs to (business structure). For one ERP's part
 * of a split order (`shared`), the total is the part's own lines plus its share of the
 * shipping (`shipping`), not the order's.
 * @param {object} order the Commerce order (for a part, with only the part's lines)
 * @param {object} [settings] the website's settings
 * @param {{ shared?: boolean, shipping?: number }} [options] `shipping`: a part's share
 */
export function erpOrderFrom(order, settings = {}, { shared, shipping } = {}) {
  const rawItems = order.items ?? [];
  const items = Array.isArray(rawItems) ? rawItems : Object.values(rawItems);
  const parents = items.filter((item) => !item.parent_item_id && item.sku);
  const charge = shippingFor(order, shared, shipping);
  return {
    currency: order.base_currency_code || "USD",
    // The ERP keeps Commerce's numbers as the customer's references (its contract version 16):
    // the order number, and each line's item id. The entity id stays here; the translation
    // module finds it again by the order number (#src/ingestion/translate).
    // A line a promotion discounted carries the amount off the whole line (the ERP's contract
    // version 17), so the ERP's line is worth what the buyer paid for it; the ERP does not
    // reprice the order. A line with no discount carries no `discount`.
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
    // The ERP shows it as its own Shipping figure on the order and invoice, so a payment of
    // the invoice carries it back (contract version 25).
    shipping: charge,
    total: shared
      ? Math.round((linesTotal(parents) + charge) * 100) / 100
      : Number(order.base_grand_total ?? 0),
  };
}

/**
 * The payment reference this ERP's order carries when Commerce captured the money at checkout
 * (AB-26s; the ERP's contract version 18), read from the order as Commerce answers it over
 * REST (`found.payment`; the event carries none). A part of a split order carries its own
 * share, its part's total with its share of the shipping, so each ERP's invoice closes.
 */
function paymentFor(request, found, shared) {
  const payment = paymentReferenceOf(
    found.payment,
    shared ? request.total : undefined,
  );
  return payment ? { payment } : {};
}

/**
 * Which ERP sells a mixed order is the routing layer's call (out of scope); but an order
 * with NO line this ERP owns is not this ERP's at all (rule M3). Under `all`, every order is.
 */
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

/**
 * The buyer's Commerce company, so the ERP books the order to the right partner. Null
 * for a guest, for a customer in no company, or when the read fails: the ERP then falls
 * back to its other hints, and a wrong company is worse than the walk-in partner.
 */
/** The ERP customer the key map pairs with the buyer's company, or null (not paired, or unreadable). */
async function erpCustomerFor(commerceCompanyId, order, deps, erpId) {
  if (!deps.erpCustomerOf || commerceCompanyId === null) {
    return null;
  }
  try {
    // A part names its own ERP (several ERPs): the company is a customer in each of them.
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

/** An event that carries no order number: the save that wrote the ERP number back, or junk. */
function withoutNumber(order) {
  if (order?.ext_order_id) {
    // Commerce raises the save event again for the write-back of the ERP number, with
    // only the saved fields in it (measured 2026-09-25: a 400 "no order number" three
    // milliseconds after the write-back). Ours, and done.
    return result("skipped", 200, "the save that wrote the ERP number back.");
  }
  const fields = Object.keys(order ?? {}).join(", ") || "none";
  return result(
    "dropped",
    BAD_REQUEST,
    `The event carries no order number (fields: ${fields}).`,
  );
}

/**
 * The checks before an order is sent: it has a number, its website sends orders, this ERP owns
 * a line of it, Commerce can read it, and (for a whole order) it has no ERP number yet. A part
 * the router chose (`shared`) skips the ownership and ERP-number checks: they are the router's.
 * @returns {Promise<{ stop: object } | { found: object, label: string, settings: object }>}
 */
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

/** A part the router chose, taken by its ERP: noted on the order, no single-ERP write-back. */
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

/**
 * Send one order event's order to the ERP.
 * @param {object} params action params (ERP and Commerce credentials)
 * @param {object} order the event's `data.value`
 * @param {object} deps `{ erp, findOrder, setExtOrderId, addNote, settingsFor, ownsSku?, recordProgress?, logger }`
 * @param {{ shared?: boolean, erpId?: string, shipping?: number }} [options] `erpId`: the ERP this part goes to,
 *   whose customer the buyer is (several ERPs). `shared`: this is one ERP's part of an order several
 *   ERPs share (src/router/route-order.js). The router already chose its lines, and the
 *   order's one ERP number field is not this part's to read or write. `shipping`: that part's
 *   share of the order's shipping (AB-81); a whole order sends all of its own.
 * @returns {Promise<{ outcome: "sent"|"skipped"|"held"|"dropped"|"failed", statusCode: number, message: string, erpNumber?: string }>}
 */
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
  // Say the handover has started BEFORE the ERP is called (D8, 2026-09-25): a run that dies
  // after the ERP took the order used to leave no record at all, so the Admin screen said
  // it was never sent. The order itself says so too, as a staff note.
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
        // The ERP's own number from the key map is all that names the customer: the ERP
        // holds no Commerce id (contract version 3). Unpaired, it is the walk-in customer's.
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
      // The prefix tells this ERP's numbers from another's on the same store (rule M4).
      await deps.setExtOrderId(
        params,
        found.entityId,
        withPrefix(number, orderPrefix(settings, params)),
      );
    } catch (error) {
      // The ERP has the order; only the write-back failed. Delivered again, the ERP answers
      // the same sales order (it creates once per Commerce order), so a retry is safe.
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

/**
 * Send one order again, from the Commerce Admin screen's Retry. The event that first
 * carried it is long gone, so the order is read from Commerce, and it goes through the
 * same send as the first time — as new, since a retry is exactly a later save. The
 * website's settings still apply, and an order that has an ERP number is left alone.
 * @param {object} params action params (ERP and Commerce credentials)
 * @param {string} incrementId the order number a shopper sees
 * @param {object} deps `sendOrderToErp`'s, plus `getOrder(params, incrementId)` and, optionally,
 *   `send` (the router; defaults to `sendOrderToErp`)
 * @returns {Promise<{ outcome: string, statusCode: number, message: string }>}
 */
export async function retryOrderToErp(params, incrementId, deps) {
  const order = await deps.getOrder(params, incrementId);
  if (!order) {
    return {
      message: `Commerce has no order ${incrementId}.`,
      outcome: "dropped",
      statusCode: NOT_FOUND,
    };
  }
  // `deps.send` is the router when the real collaborators are used (lib/order-deps.js).
  const send = deps.send ?? sendOrderToErp;
  return send(params, { ...order, _isNew: true }, deps);
}
