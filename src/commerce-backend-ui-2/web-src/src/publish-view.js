import { counted, money } from "#web/record-fields.js";

export const STARTED_BY = Object.freeze({
  "demo-builder": "Run by Demo Builder",
  schedule: "Run on its schedule",
});

export function priceText(value) {
  if (!value) {
    return "None";
  }
  return value.priceType === "discount"
    ? `${value.price}% off`
    : money(value.price);
}

export function publishFacts(entry) {
  const prices = (n) => counted(n ?? 0, "price", "prices");
  return [
    { label: "Written", values: [prices(entry.written)] },
    { label: "Removed", values: [prices(entry.removed)] },
    { label: "Unchanged", values: [prices(entry.unchanged)] },
    { label: "Skipped", values: [COUNT.format(entry.skipped?.length ?? 0)] },
    { label: "Failed", values: [COUNT.format(entry.failed?.length ?? 0)] },
  ];
}

export function publishChanges(entry) {
  const names = entry.companies ?? {};
  return (entry.changes ?? []).map((change) => {
    const company = names[change.companyId] ?? `Company ${change.companyId}`;
    const site = change.websiteId ? `, website ${change.websiteId}` : "";
    return {
      label: `${company}: ${change.sku}, quantity ${COUNT.format(change.quantity)}${site}`,
      values: [priceText(change.from), priceText(change.to)],
    };
  });
}

const COUNT = new Intl.NumberFormat("en-US");

const OWN_SUBJECT = /^partner \S+ /u;

export function publishProblems(entry, erpName = (id) => `ERP ${id}`) {
  const line = (x, why) => {
    if (!x.partnerId) {
      return `${erpName(x.erpId)}: ${why}`;
    }
    const reason = String(why ?? "");
    return OWN_SUBJECT.test(reason)
      ? `Customer ${x.partnerId} ${reason.replace(OWN_SUBJECT, "")}`
      : `Customer ${x.partnerId}: ${reason}`;
  };
  return [
    ...(entry.failed ?? []).map((x) => line(x, x.error)),
    ...(entry.skipped ?? []).map((x) => line(x, x.reason)),
  ];
}
