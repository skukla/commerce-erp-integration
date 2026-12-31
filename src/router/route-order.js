import { isBlocked, noteCompanyOrder } from "#lib/erp-blocks";
import { adapterFor, listErps } from "#lib/erps";
import { linesValue, shippingOf, shippingShares } from "#lib/order-amounts";
import {
  FINAL_OUTCOMES,
  partStatusOf,
  readOrderParts,
  writeOrderParts,
} from "#lib/order-parts";
import { OWNS } from "#lib/structure";
import { applyCombinedStatus } from "#router/combined-status";
import { ownershipOf, ownersOfLine } from "#router/ownership";

const SERVER_UNAVAILABLE = 503;
const BAD_REQUEST = 400;

export function linesOf(order) {
  const items = order?.items ?? [];
  return Array.isArray(items) ? items : Object.values(items);
}

async function websiteOfOrder(params, order, erps, deps) {
  const byWebsite = erps.some(
    (entry) => ownershipOf(entry).structure_owns === OWNS.WEBSITES,
  );
  if (!(byWebsite && deps?.websiteCodeOf) || order?.store_id === undefined) {
    return;
  }
  try {
    return (await deps.websiteCodeOf(params, order.store_id)) ?? undefined;
  } catch (error) {
    deps.logger?.warn?.(
      `order ${order.increment_id ?? ""}: website of store ${order.store_id} not read: ${error.message}`,
    );
  }
}

export async function splitLines(params, order, erps, deps) {
  const lines = linesOf(order);
  const websiteCode = await websiteOfOrder(params, order, erps, deps);
  const byErp = new Map();
  const unrouted = [];
  const conflicts = [];
  const ownerOfItem = new Map();
  const keyOf = (line) => line.item_id ?? `line-${lines.indexOf(line)}`;
  for (const line of lines.filter((l) => !l.parent_item_id && l.sku)) {
    // biome-ignore lint/performance/noAwaitInLoops: a few lines, in order
    const owners = await ownersOfLine(
      params,
      { sku: line.sku, websiteCode },
      erps,
      deps.ownsSku,
    );
    if (owners.length === 0) {
      unrouted.push(line.sku);
    } else if (owners.length > 1) {
      conflicts.push({ erps: owners, sku: line.sku });
    } else {
      ownerOfItem.set(keyOf(line), owners[0]);
    }
  }
  for (const line of lines) {
    const owner = ownerOfItem.get(line.parent_item_id ?? keyOf(line));
    if (owner) {
      byErp.set(owner, [...(byErp.get(owner) ?? []), line]);
    }
  }
  const warnings = await variantWarnings(
    params,
    { lines, ownerOfItem, websiteCode },
    erps,
    deps,
  );
  return { byErp, conflicts, unrouted, warnings };
}

async function variantWarnings(params, split, erps, deps) {
  const { lines, ownerOfItem, websiteCode } = split;
  const warnings = new Map();
  if (!deps?.variantsOf) {
    return warnings;
  }
  const configurables = lines.filter(
    (l) =>
      l.product_type === "configurable" &&
      !l.parent_item_id &&
      ownerOfItem.has(l.item_id),
  );
  for (const line of configurables) {
    // biome-ignore lint/performance/noAwaitInLoops: few configurable lines, in order
    const warning = await variantWarning(
      params,
      { line, websiteCode },
      erps,
      deps,
    );
    if (warning) {
      const owner = ownerOfItem.get(line.item_id);
      warnings.set(owner, [...(warnings.get(owner) ?? []), warning]);
    }
  }
  return warnings;
}

async function variantWarning(params, { line, websiteCode }, erps, deps) {
  try {
    const { parentSku, skus } = await deps.variantsOf(params, line.product_id);
    const byOwner = new Map();
    for (const sku of skus) {
      // biome-ignore lint/performance/noAwaitInLoops: few variants, one read each, in order
      const owners = await ownersOfLine(
        params,
        { sku, websiteCode },
        erps,
        deps.ownsSku,
      );
      for (const owner of owners) {
        byOwner.set(owner, [...(byOwner.get(owner) ?? []), sku]);
      }
    }
    if (byOwner.size <= 1) {
      return null;
    }
    const owners = [...byOwner]
      .map(([owner, owned]) => `${owner}: ${owned.join(", ")}`)
      .join("; ");
    return `${parentSku}'s variants belong to different ERPs (${owners}); fix the setup.`;
  } catch (error) {
    deps.logger?.warn?.(
      `variants of ${line.sku} not checked: ${error.message}`,
    );
    return null;
  }
}

async function promisesFor(params, entry, lines, deps) {
  if (!deps?.promisesFor) {
    return null;
  }
  try {
    return await deps.promisesFor(params, entry, lines);
  } catch (error) {
    deps.logger?.warn?.(
      `${entry.name}: availability not asked: ${error.message}`,
    );
    return null;
  }
}

async function companyOfOrder(params, order, deps) {
  if (
    !deps?.companyIdOf ||
    order.customer_id === undefined ||
    order.customer_id === null
  ) {
    return null;
  }
  try {
    return await deps.companyIdOf(params, order.customer_id);
  } catch (error) {
    deps.logger?.warn?.(
      `order ${order.increment_id}: company not read: ${error.message}`,
    );
    return null;
  }
}

async function withOrderId(params, order, deps) {
  if (order.entity_id !== undefined || !deps?.findOrder) {
    return order;
  }
  try {
    const found = await deps.findOrder(params, order.increment_id);
    return found ? { ...order, entity_id: found.entityId } : order;
  } catch (error) {
    deps.logger?.warn?.(
      `order ${order.increment_id}: not read from Commerce: ${error.message}`,
    );
    return order;
  }
}

async function writeCombinedStatus(params, order, record, deps) {
  if (order.entity_id === undefined) {
    return;
  }
  try {
    await applyCombinedStatus(params, order.entity_id, record);
  } catch (error) {
    deps?.logger?.warn?.(
      `order ${order.increment_id}: status not written: ${error.message}`,
    );
  }
}

const lacksId = (line) => line.item_id === undefined || line.item_id === null;

async function withItemIds(params, order, deps) {
  const read = deps?.getOrder
    ? await deps.getOrder(params, order.increment_id)
    : null;
  const lines = linesOf(read);
  if (lines.length > 0 && !lines.some(lacksId)) {
    return { order: { ...order, items: lines } };
  }
  return {
    stop: {
      message: `order ${order.increment_id}: its lines carry no Commerce item ids, and they could not be read from Commerce; nothing was sent to any ERP.`,
      outcome: "held",
      statusCode: SERVER_UNAVAILABLE,
    },
  };
}

function combine(label, outcomes, notes) {
  const all = Object.values(outcomes);
  const message = [...all.map((o) => o.message), ...notes].join(" ");
  const retryable = all.filter((o) => !(o.heldByBlock || o.refused));
  if (retryable.some((o) => o.outcome === "held" || o.outcome === "failed")) {
    return { message, outcome: "held", statusCode: SERVER_UNAVAILABLE };
  }
  if (all.some((o) => o.outcome === "sent")) {
    return { message, outcome: "sent", statusCode: 200 };
  }
  if (all.length > 0 && all.every((o) => o.refused)) {
    return { message, outcome: "dropped", statusCode: BAD_REQUEST };
  }
  if (all.length === 0 && notes.length > 0) {
    return { message, outcome: "dropped", statusCode: BAD_REQUEST };
  }
  return {
    message: message || `${label}: every part was already sent.`,
    outcome: "skipped",
    statusCode: 200,
  };
}

function alreadyWithErp(part) {
  return Boolean(
    part && (part.erpNumber || FINAL_OUTCOMES.includes(part.status)),
  );
}

async function routeToSeveral(params, event, deps, erps) {
  const order = await withOrderId(params, event, deps);
  const label = `order ${order.increment_id}`;
  const { byErp, unrouted, conflicts, warnings } = await splitLines(
    params,
    order,
    erps,
    deps,
  );
  const shipping = shippingShares(
    shippingOf(order),
    new Map([...byErp].map(([id, lines]) => [id, linesValue(lines)])),
  );
  const record = await readOrderParts(order.increment_id);
  record.unrouted = unrouted;
  record.conflicts = conflicts;
  const companyId = await companyOfOrder(params, order, deps);
  if (companyId) {
    record.companyId = companyId;
    if (order.entity_id !== undefined) {
      await noteCompanyOrder(companyId, order.increment_id, order.entity_id);
    }
  }
  const outcomes = {};
  for (const entry of erps.filter((e) => byErp.has(e.id))) {
    const lines = byErp.get(entry.id);
    const known = record.parts[entry.id];
    if (alreadyWithErp(known)) {
      continue;
    }
    record.parts[entry.id] = {
      itemIds: lines
        .map((l) => Number(l.item_id))
        .filter((id) => Number.isFinite(id)),
      shipping: shipping.get(entry.id) ?? 0,
      skus: lines.filter((l) => !l.parent_item_id).map((l) => l.sku),
      status: "sending",
      ...(warnings.has(entry.id) ? { warnings: warnings.get(entry.id) } : {}),
    };
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, the record saved in order
    if (companyId && (await isBlocked(companyId, entry.id))) {
      const message = `${entry.name} blocks this company; its lines wait until it lifts the block.`;
      record.parts[entry.id] = {
        ...record.parts[entry.id],
        heldBy: "block",
        message,
        status: "held",
      };
      await writeOrderParts(order.increment_id, record);
      outcomes[entry.id] = { heldByBlock: true, message, outcome: "held" };
      continue;
    }
    await writeOrderParts(order.increment_id, record);
    const promises = await promisesFor(params, entry, lines, deps);
    const outcome = await adapterFor(entry).sendPart(
      params,
      {
        erp: entry,
        lines,
        order,
        shared: true,
        shipping: shipping.get(entry.id) ?? 0,
      },
      deps,
    );
    const status = partStatusOf(outcome);
    record.parts[entry.id] = {
      ...record.parts[entry.id],
      ...(outcome.erpNumber ? { erpNumber: outcome.erpNumber } : {}),
      ...(promises ? { promises } : {}),
      message: outcome.message,
      ...status,
    };
    await writeOrderParts(order.increment_id, record);
    outcomes[entry.id] =
      outcome.outcome === "dropped"
        ? { ...outcome, outcome: "failed", refused: true }
        : outcome;
  }
  if (Object.keys(outcomes).length === 0) {
    await writeOrderParts(order.increment_id, record);
  }
  await writeCombinedStatus(params, order, record, deps);
  const notes = [
    ...unrouted.map(
      (sku) => `${label}: ${sku} belongs to no ERP and was held back.`,
    ),
    ...conflicts.map(
      (c) =>
        `${label}: ${c.sku} is claimed by ${c.erps.join(" and ")}; fix the setup.`,
    ),
  ];
  return combine(label, outcomes, notes);
}

export function routeOrder(params, order, deps, erps) {
  if (erps) {
    return routeOver(params, order, deps, erps);
  }
  if (deps?.loadErps) {
    return deps
      .loadErps(params)
      .then((list) => routeOver(params, order, deps, list));
  }
  return routeOver(params, order, deps, listErps(params));
}

function wholePart(order) {
  const lines = linesOf(order);
  return {
    itemIds: lines
      .map((l) => Number(l.item_id))
      .filter((id) => Number.isFinite(id)),
    skus: lines.filter((l) => !l.parent_item_id && l.sku).map((l) => l.sku),
  };
}

function routeToOne(params, order, deps, entry) {
  const adapter = adapterFor(entry);
  const send = () =>
    adapter.sendPart(
      params,
      { erp: entry, lines: linesOf(order), order },
      deps,
    );
  return routeCompanyOrder(params, order, deps, entry, send);
}

async function routeCompanyOrder(params, event, deps, entry, send) {
  const companyId = await companyOfOrder(params, event, deps);
  if (!companyId) {
    return send();
  }
  const order = await withOrderId(params, event, deps);
  if (order.entity_id !== undefined) {
    await noteCompanyOrder(companyId, order.increment_id, order.entity_id);
  }
  const record = await readOrderParts(order.increment_id);
  record.companyId = companyId;
  if (await isBlocked(companyId, entry.id)) {
    const message = `${entry.name} blocks this company; the order waits until it lifts the block.`;
    record.parts[entry.id] = {
      ...wholePart(order),
      heldBy: "block",
      message,
      status: "held",
    };
    await writeOrderParts(order.increment_id, record);
    if (order.entity_id !== undefined) {
      await applyCombinedStatus(params, order.entity_id, record);
      await deps.addNote?.(params, order.entity_id, message);
    }
    return { message, outcome: "skipped", statusCode: 200 };
  }
  const promises = await promisesFor(params, entry, linesOf(order), deps);
  const outcome = await send();
  record.parts[entry.id] = {
    ...wholePart(order),
    ...(outcome.erpNumber ? { erpNumber: outcome.erpNumber } : {}),
    ...(promises ? { promises } : {}),
    message: outcome.message,
    status: outcome.outcome,
  };
  await writeOrderParts(order.increment_id, record);
  return outcome;
}

function routeOver(params, order, deps, erps) {
  const [first] = erps;
  if (!order?.increment_id) {
    return adapterFor(first).sendPart(
      params,
      { erp: first, lines: linesOf(order), order },
      deps,
    );
  }
  if (linesOf(order).some(lacksId)) {
    return withItemIds(params, order, deps).then((ready) =>
      "stop" in ready
        ? ready.stop
        : routeNumbered(params, ready.order, deps, erps),
    );
  }
  return routeNumbered(params, order, deps, erps);
}

function routeNumbered(params, order, deps, erps) {
  const [first] = erps;
  if (erps.length === 1) {
    return routeToOne(params, order, deps, first);
  }
  return routeToSeveral(params, order, deps, erps);
}
