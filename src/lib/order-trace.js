import { splitExtOrderId } from "#lib/structure";

const ERP_STATUS = {
  cancelled: "canceled it",
  confirmed: "confirmed it",
  created: "created sales order",
  invoiced: "invoiced it",
  shipped: "shipped it",
};

const CROSSING_SUBJECT = {
  cancel: "Cancellation",
  invoice: "Invoice",
  "order-status": "Status",
  shipment: "Shipment",
};

const NOT_THROUGH = new Set(["held", "dropped", "failed", "refused"]);

function step(at, where, what, crossing) {
  const outcome = crossing?.outcome;
  return {
    at,
    what,
    where,
    ...(crossing?.message ? { detail: crossing.message } : {}),
    ...(outcome ? { outcome } : {}),
    ...(crossing?.attempts > 1 ? { tries: crossing.attempts } : {}),
    ...(crossing && NOT_THROUGH.has(outcome)
      ? { retry: retryFor(crossing) }
      : {}),
  };
}

function retryFor(crossing) {
  if (crossing.eventId) {
    return { eventId: crossing.eventId };
  }
  return crossing.erpId
    ? { erpId: crossing.erpId, incrementId: crossing.ref }
    : { incrementId: crossing.ref };
}

function sendStep(crossing, erpName) {
  const what = {
    dropped: `Not sent to ${erpName}`,
    failed: `Taken by ${erpName}; its number did not reach Commerce`,
    held: `Waiting for ${erpName}`,
    sending: `Sending to ${erpName}`,
    sent: `Sent to ${erpName}`,
  };
  return step(
    crossing.lastAt,
    "integration",
    what[crossing.outcome] ?? `Sent to ${erpName}`,
    crossing,
  );
}

function partWhat(part) {
  const name = part.erpName;
  if (part.status === "failed") {
    return part.refused ? `Refused by ${name}` : `Not taken by ${name}`;
  }
  const what = {
    cancelled: `Canceled by ${name}`,
    held: `Waiting for ${name}`,
    sending: `Sending to ${name}`,
  };
  return what[part.status] ?? `Sent to ${name}`;
}

function partSteps(crossing, parts) {
  return parts.map((part) =>
    step(crossing.lastAt, "integration", partWhat(part), {
      ...(part.erpId ? { erpId: part.erpId } : {}),
      message: part.message,
      outcome: part.status,
      ref: crossing.ref,
    }),
  );
}

function returnStep(crossing, erpNames) {
  const subject = CROSSING_SUBJECT[crossing.kind] ?? "Update";
  const from = erpNames?.[crossing.event?.data?.erpId];
  const applied = crossing.outcome === "applied";
  return step(
    crossing.lastAt,
    "integration",
    `${subject}${from ? ` from ${from}` : ""} ${applied ? "applied to" : "not applied to"} Commerce`,
    crossing,
  );
}

function erpSteps(erpOrder, erpName) {
  return (erpOrder?.history ?? []).map((entry) => {
    const said = ERP_STATUS[entry.status] ?? entry.status;
    const what =
      entry.status === "created"
        ? `${erpName} created sales order ${erpOrder.number}`
        : `${erpName} ${said}`;
    return step(entry.at, "erp", what);
  });
}

export function buildOrderTrace({
  commerceOrder,
  commerceUnavailable = false,
  crossings,
  erpName,
  erpNames,
  erpOrder: oneErpOrder,
  erpOrders,
  incrementId,
  parts,
}) {
  const sides = erpOrders ?? [{ erpName, erpOrder: oneErpOrder }];
  const erpOrder = sides.find((side) => side.erpOrder)?.erpOrder ?? null;
  const steps = [];
  if (commerceOrder) {
    steps.push(
      step(
        commerceOrder.created_at,
        "commerce",
        `Order ${commerceOrder.increment_id} placed`,
      ),
    );
  }
  for (const crossing of crossings ?? []) {
    if (crossing.direction !== "to-erp") {
      steps.push(returnStep(crossing, erpNames));
    } else if (crossing.kind === "order" && parts?.length > 0) {
      steps.push(...partSteps(crossing, parts));
    } else {
      steps.push(sendStep(crossing, erpName));
    }
  }
  for (const side of sides) {
    steps.push(...erpSteps(side.erpOrder, side.erpName));
  }
  steps.sort((a, b) => String(a.at).localeCompare(String(b.at)));

  return {
    steps,
    summary: {
      commerceAnswered: !commerceUnavailable,
      commerceStatus: commerceOrder?.status ?? null,
      erpNumber:
        erpOrder?.number ??
        splitExtOrderId(commerceOrder?.ext_order_id).number ??
        null,
      erpStatus: erpOrder?.status ?? null,
      incrementId:
        commerceOrder?.increment_id ??
        (commerceUnavailable ? (incrementId ?? null) : null),
      reachedErp: Boolean(erpOrder),
      ...erpsSummary(erpOrders, parts),
    },
  };
}

function erpsSummary(erpOrders, parts) {
  if (parts?.length > 0) {
    return {
      erps: parts.map((part) => {
        const side = erpOrders?.find((s) => s.erpName === part.erpName);
        return {
          ...erpSummary(side ?? { erpName: part.erpName }),
          number:
            side?.erpOrder?.number ?? side?.number ?? part.erpNumber ?? null,
          part: part.status,
        };
      }),
    };
  }
  return erpOrders ? { erps: erpOrders.map(erpSummary) } : {};
}

function erpSummary(side) {
  return {
    name: side.erpName,
    number: side.erpOrder?.number ?? side.number ?? null,
    status: side.erpOrder?.status ?? null,
  };
}
