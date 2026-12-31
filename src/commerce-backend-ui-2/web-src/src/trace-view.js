const WHERE = {
  commerce: "Commerce",
  erp: "ERP",
  integration: "Integration",
};

const PART_WAITS = {
  failed: "was not taken (failed)",
  held: "waits (held)",
  sending: "is being sent",
};

const NOT_THROUGH = new Set(["held", "dropped", "failed", "refused"]);
const WAITING = new Set(["held", "sending"]);

export function traceRow(step, index) {
  const failed = NOT_THROUGH.has(step.outcome);
  const resend = step.retry?.erpId ? step.retry : null;
  let tone = "ok";
  if (WAITING.has(step.outcome)) {
    tone = "warn";
  } else if (failed) {
    tone = "bad";
  }
  return {
    at: step.at,
    detail: step.detail ?? "",
    failed,
    key: `${index}-${step.at}`,
    resend,
    retry: resend ? null : (step.retry ?? null),
    tone,
    tries: step.tries ? `${step.tries} tries` : "",
    what: step.what,
    where: WHERE[step.where] ?? step.where,
  };
}

const PART_SHORT = {
  dropped: "Not sent",
  failed: "Not taken",
  held: "Waiting",
  sending: "Sending",
};

function statusWord(status) {
  const word = status === "cancelled" ? "canceled" : String(status);
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function sideValue(number, status, part) {
  if (number) {
    return status
      ? `${number} · ${statusWord(status).toLowerCase()}`
      : String(number);
  }
  return PART_SHORT[part] ?? "Not reached";
}

export function traceSummary(summary, erpName) {
  const commerce = {
    label: "In Commerce",
    value: summary?.commerceStatus ? statusWord(summary.commerceStatus) : "–",
  };
  const sides = summary?.erps ?? [
    {
      name: erpName,
      number: summary?.reachedErp ? summary.erpNumber : null,
      status: summary?.erpStatus,
    },
  ];
  return [
    commerce,
    ...sides.map((side) => ({
      label: side.name,
      value: sideValue(side.number, side.status, side.part),
    })),
  ];
}

export function traceHeadline(summary, erpName) {
  if (!summary?.incrementId) {
    return "No order with that number.";
  }
  const missing =
    summary.commerceAnswered === false
      ? "Commerce did not answer, so its part of this order is missing. "
      : "";
  const erps = summary.erps ?? [];
  return (
    missing +
    (erps.length > 1
      ? partsHeadline(summary, erps)
      : erpHeadline(summary, erpName))
  );
}

function partsHeadline(summary, erps) {
  const inCommerce = summary.commerceStatus
    ? `, ${summary.commerceStatus} in Commerce`
    : "";
  const each = erps.map((side) => {
    if (!side.number) {
      return `${side.name}: its part ${PART_WAITS[side.part] ?? `is ${side.part}`}.`;
    }
    return side.status
      ? `${side.name} order ${side.number}: ${side.status} there.`
      : `${side.name} order ${side.number}: ${side.name} did not answer for it.`;
  });
  return [
    `Order ${summary.incrementId} is in ${erps.length} parts${inCommerce}.`,
    ...each,
  ].join(" ");
}

function erpHeadline(summary, erpName) {
  if (!summary.reachedErp) {
    return summary.erpNumber
      ? `Order ${summary.incrementId} is ${erpName} order ${summary.erpNumber}, which ${erpName} did not answer for.`
      : `Order ${summary.incrementId} has not reached ${erpName}.`;
  }
  const inCommerce = summary.commerceStatus
    ? `, ${summary.commerceStatus} in Commerce`
    : "";
  return `Order ${summary.incrementId} is ${erpName} order ${summary.erpNumber}: ${summary.erpStatus} there${inCommerce}.`;
}
