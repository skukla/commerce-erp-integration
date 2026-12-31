import { paramsForErp } from "#adapters/contract";
import { COMMERCE_EVENTS, originOf } from "#lib/commerce-events";
import { erp as erpClient } from "#lib/erp";
import { erpById, loadErps } from "#lib/erps";
import { openToInvoice } from "#lib/invoiced-in-commerce";
import {
  lockOrder,
  readOrderParts,
  unlockOrder,
  writeOrderParts,
} from "#lib/order-parts";
import { sentToErp } from "#lib/own-writes";
import { findPart } from "#router/part-outcomes";
import {
  getInvoice,
  getOrder,
  invoiceOrderItems,
} from "#src/order/commerce-order-api-client";

const SERVER_UNAVAILABLE = 503;
const BAD_REQUEST = 400;
const TOO_MANY = 429;
const SERVER_ERROR = 500;

const asList = (items) =>
  Array.isArray(items) ? items : Object.values(items ?? {});

export function inPart(part, itemId, sku) {
  if (Array.isArray(part.itemIds) && part.itemIds.length > 0) {
    return part.itemIds.includes(Number(itemId));
  }
  return Boolean(sku) && (part.skus ?? []).includes(sku);
}

async function findSplitPart(params, data, deps) {
  const erps = deps.erps ?? (await loadErps(params));
  if (erps.length <= 1) {
    return null;
  }
  const record = await readOrderParts(data?.incrementId);
  if (Object.keys(record.parts).length === 0) {
    return {
      matched: false,
      reason: `order ${data?.incrementId} was not routed`,
    };
  }
  const erpId = findPart(record, data ?? {});
  if (!erpId) {
    return {
      matched: false,
      reason: `order ${data?.incrementId}: no part for ERP ${data?.erpId ?? "(unnamed)"} sales order ${data?.erpNumber}`,
    };
  }
  return {
    erpId,
    erpName: erpById(erps, erpId)?.name ?? erpId,
    matched: true,
    part: record.parts[erpId],
  };
}

const noLineOfPart = (data, found, kind, done) => ({
  matched: false,
  reason: `order ${data.incrementId}: the ${kind} names no line of ${found.erpName}'s part; nothing was ${done} in Commerce`,
});

function splitDue(items, part, open) {
  const invoiced = { ...(part.invoiced ?? {}) };
  const before = { ...(part.invoicedBefore ?? {}) };
  const due = [];
  for (const item of items) {
    const id = Number(item.order_item_id);
    const wanted = Number(item.qty) - Number(invoiced[id] ?? 0);
    if (wanted > 0) {
      const now = Math.min(wanted, open.get(id) ?? wanted);
      if (now > 0) {
        due.push({ order_item_id: id, qty: now });
      }
      if (wanted > now) {
        before[id] = Number(before[id] ?? 0) + wanted - now;
      }
      invoiced[id] = Number(invoiced[id] ?? 0) + wanted;
    }
  }
  return { before, due, invoiced };
}

async function invoiceUnderLock(params, orderId, found, items, deps) {
  const { incrementId, erpId } = found;
  const token = await lockOrder(incrementId, {
    attempts: deps.attempts,
    wait: deps.wait,
  });
  if (!token) {
    return {
      busy: true,
      reason: `order ${incrementId}: another invoice is being created; try again`,
    };
  }
  try {
    const record = await readOrderParts(incrementId);
    const part = record.parts[erpId];
    const order = await (deps.getOrder ?? getOrder)(params, orderId);
    const { before, due, invoiced } = splitDue(
      items,
      part,
      openToInvoice(order),
    );
    if (due.length > 0) {
      await (deps.invoiceItems ?? invoiceOrderItems)(params, orderId, due);
    }
    if (JSON.stringify(invoiced) !== JSON.stringify(part.invoiced ?? {})) {
      record.parts[erpId] = { ...part, invoiced, invoicedBefore: before };
      await writeOrderParts(incrementId, record);
    }
    const had = items
      .filter((item) => Number(before[item.order_item_id] ?? 0) > 0)
      .map((item) => ({
        order_item_id: Number(item.order_item_id),
        qty: Number(before[item.order_item_id]),
        sku: item.sku,
      }));
    return { before: had, erpId, invoiced: due, matched: true };
  } finally {
    await unlockOrder(incrementId, token);
  }
}

export async function invoicePart(params, orderId, data, deps = {}) {
  const found = await findSplitPart(params, data, deps);
  if (!found?.matched) {
    return found;
  }
  const items = asList(data.items)
    .filter((item) => inPart(found.part, item.orderItemId, item.sku))
    .map((item) => ({
      order_item_id: Number(item.orderItemId),
      qty: Number(item.qty),
      sku: item.sku,
    }));
  if (items.length === 0) {
    return noLineOfPart(data, found, "invoice", "invoiced");
  }
  const done = await invoiceUnderLock(
    params,
    orderId,
    { erpId: found.erpId, incrementId: data.incrementId },
    items,
    deps,
  );
  return "busy" in done ? done : { ...done, erpName: found.erpName };
}

export async function prepareShipment(
  params,
  orderId,
  data,
  shipment,
  deps = {},
) {
  const found = await findSplitPart(params, data, deps);
  if (!found?.matched) {
    return found;
  }
  const skuOf = new Map(
    asList(data.items).map((item) => [Number(item.orderItemId), item.sku]),
  );
  const own = (shipment?.items ?? []).filter((item) =>
    inPart(
      found.part,
      item.order_item_id,
      skuOf.get(Number(item.order_item_id)),
    ),
  );
  if (own.length === 0) {
    return noLineOfPart(data, found, "shipment", "shipped");
  }
  const invoiced = await invoiceUnderLock(
    params,
    orderId,
    { erpId: found.erpId, incrementId: data.incrementId },
    own,
    deps,
  );
  if ("busy" in invoiced) {
    return invoiced;
  }
  return { erpId: found.erpId, items: own, matched: true };
}

export async function recordShipped(incrementId, erpId, items) {
  const record = await readOrderParts(incrementId);
  const part = record.parts[erpId];
  if (!part) {
    return;
  }
  const shipped = { ...(part.shipped ?? {}) };
  for (const item of items) {
    shipped[item.order_item_id] =
      Number(shipped[item.order_item_id] ?? 0) + Number(item.qty);
  }
  record.parts[erpId] = { ...part, shipped };
  await writeOrderParts(incrementId, record);
}

function refusedForGood(res) {
  const status = Number(res?.status);
  return (
    !res?.ok &&
    status >= BAD_REQUEST &&
    status < SERVER_ERROR &&
    status !== TOO_MANY
  );
}

function tellErp(params, kind, doc, entry, part, lines, client) {
  return sentToErp(
    {
      erpId: entry.id,
      kind,
      ...(kind === "shipment" ? { lines } : {}),
      salesOrder: part.erpNumber,
    },
    () => askErp(params, kind, doc, entry, part, lines, client),
  );
}

function askErp(params, kind, doc, entry, part, lines, client) {
  const erpParams = paramsForErp(params, entry);
  if (kind === "shipment") {
    return client.fromCommerce.ship(erpParams, part.erpNumber, {
      externalReference: String(doc.entity_id),
      lines,
      origin: originOf(
        COMMERCE_EVENTS.shipmentSaved,
        params,
        doc.increment_id ?? doc.entity_id,
      ),
      warehouse: doc.extension_attributes?.source_code ?? null,
    });
  }
  return client.fromCommerce.invoice(erpParams, part.erpNumber, {
    externalReference:
      doc.entity_id === undefined || doc.entity_id === null
        ? null
        : String(doc.entity_id),
    origin: originOf(
      COMMERCE_EVENTS.invoiceSaved,
      params,
      doc.increment_id ?? doc.entity_id,
    ),
  });
}

const hasId = (id) => id !== undefined && id !== null;

async function linesOfDocument(params, kind, doc, order, deps) {
  let listed = asList(doc.items);
  if (kind === "invoice" && listed.length === 0 && hasId(doc.entity_id)) {
    const invoice = await (deps.getInvoice ?? getInvoice)(
      params,
      Number(doc.entity_id),
    );
    listed = asList(invoice?.items);
  }
  const children = new Set(
    asList(order.items)
      .filter((line) => line.parent_item_id)
      .map((line) => Number(line.item_id)),
  );
  return listed
    .filter((item) => item && item.order_item_id !== undefined)
    .filter((item) => !children.has(Number(item.order_item_id)))
    .map((item) => ({
      customerLineReference: String(item.order_item_id),
      qty: Number(item.qty),
    }));
}

export async function fulfilmentFromCommerce(params, kind, doc, deps = {}) {
  const erps = deps.erps ?? (await loadErps(params));
  if (erps.length <= 1) {
    return null;
  }
  const order = await (deps.getOrder ?? getOrder)(
    params,
    Number(doc?.order_id),
  );
  const record = order ? await readOrderParts(order.increment_id) : null;
  if (!record || Object.keys(record.parts).length === 0) {
    return null;
  }
  const items = await linesOfDocument(params, kind, doc, order, deps);
  const client = deps.erp ?? erpClient;
  const told = [];
  for (const [erpId, part] of Object.entries(record.parts)) {
    const entry = erpById(erps, erpId);
    const lines = items.filter((item) =>
      inPart(part, Number(item.customerLineReference)),
    );
    if (!(entry && part.erpNumber && lines.length > 0)) {
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, like the router
    const res = await tellErp(params, kind, doc, entry, part, lines, client);
    told.push({
      id: entry.id,
      name: entry.name,
      ok: Boolean(res?.ok),
      reason: res?.data?.errorMessage ?? null,
      refused: refusedForGood(res),
    });
  }
  const failed = told.filter((t) => !t.ok).map((t) => t.name);
  const label = `Commerce ${kind} ${doc.increment_id ?? doc.entity_id}`;
  const named = {
    erpIds: told.map((t) => t.id),
    orderRef: String(order.increment_id),
  };
  const unanswered = told.filter((t) => !t.ok);
  if (unanswered.length > 0 && unanswered.every((t) => t.refused)) {
    return {
      ...named,
      message: `${label}: ${unanswered.map((t) => `${t.name} refused it (${t.reason ?? "no reason given"})`).join("; ")}.`,
      outcome: "dropped",
      statusCode: BAD_REQUEST,
    };
  }
  if (failed.length > 0) {
    return {
      ...named,
      message: `${label}: ${failed.join(" and ")} did not take it; delivered again later.`,
      outcome: "held",
      statusCode: SERVER_UNAVAILABLE,
    };
  }
  if (told.length === 0) {
    return {
      ...named,
      message: `${label} names no lines of any ERP's part; no ERP was told.`,
      outcome: "skipped",
      statusCode: 200,
    };
  }
  return {
    ...named,
    message: `${label}: told ${told.map((t) => t.name).join(" and ")} about its lines.`,
    outcome: "sent",
    statusCode: 200,
  };
}
