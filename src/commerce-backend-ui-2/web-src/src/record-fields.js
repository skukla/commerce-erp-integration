const CHANGE = /\b(canceled|held|released) on sales order (\S+)/u;
const RECORDED_ON = /recorded on sales order (\S+)/u;
const TOOK_PART = /took its part as sales order (\S+?)\.?(?:\s|$)/gu;
const RETURN_ORDER = /as return order (\S+?)\.?(?:\s|$)/gu;
const RESET_WHAT = /^Demo reset on [^:]+: ([^;]+)/u;

const MONEY = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const COUNT = new Intl.NumberFormat("en-US");

export function money(value, currency) {
  const n = Number(value);
  const shown = Number.isFinite(n) ? MONEY.format(n) : String(value);
  return currency ? `${shown} ${currency}` : shown;
}

const row = (commerce, erp, details = "", missing = {}) => ({
  commerce,
  details,
  erp,
  missing,
});
const message = (entry) => String(entry.message ?? "");
function numbersIn(entry, pattern) {
  return [...message(entry).matchAll(pattern)].map((m) => m[1]).join(", ");
}

const commerceOrder = (ref) => `Order ${ref}`;
const salesOrder = (number) => (number ? `Sales order ${number}` : "");
function notInErp(numbers, outcome) {
  if (numbers || outcome === "sent") {
    return {};
  }
  return {
    erp: outcome === "dropped" ? "Not in the ERP" : "Not in the ERP yet",
  };
}

const salesOrders = (numbers) =>
  numbers.includes(",") ? `Sales orders ${numbers}` : salesOrder(numbers);

export const counted = (n, one, many) =>
  `${COUNT.format(n)} ${n === 1 ? one : many}`;

function companyRow(entry, details) {
  const partner = entry.event?.data?.partnerId ?? entry.ref;
  const name = entry.company?.name ?? "";
  return row(
    name,
    partner ? `Customer ${partner}` : "",
    details,
    name ? {} : { commerce: "Not paired" },
  );
}

function stockRow(entry) {
  const data = entry.event?.data;
  const lines = Array.isArray(data) ? data : [data ?? {}];
  if (lines.length !== 1) {
    return row(
      "",
      "",
      `Stock changed for ${counted(lines.length, "product", "products")}`,
    );
  }
  const [line] = lines;
  if (!line.sku) {
    return null;
  }
  const at = line.source ? ` at ${line.source}` : "";
  return row(
    line.sku,
    "",
    line.outOfStock
      ? `Out of stock${at}`
      : `Stock changed to ${COUNT.format(line.quantity ?? 0)}${at}`,
  );
}

const erpOrder = (entry, details) =>
  row(
    commerceOrder(entry.ref),
    salesOrder(entry.event?.data?.erpNumber),
    details,
  );

const FROM_ERP = {
  block: (e, d) =>
    companyRow(e, d.blocked ? "Company blocked" : "Company unblocked"),
  cancel: (e) => erpOrder(e, "Order canceled"),
  contract: (e, d) =>
    companyRow(
      e,
      `${counted(d.lines.length, "customer price", "customer prices")} updated`,
    ),
  credit: (e, d) =>
    companyRow(e, `Credit limit changed to ${money(d.creditLimit)}`),
  "credit-memo": (e, d) =>
    erpOrder(e, `Credit memo ${d.creditMemoNumber} issued`),
  hold: (e, d) =>
    erpOrder(e, d.held ? "Credit hold placed" : "Credit hold released"),
  invoice: (e, d) =>
    erpOrder(
      e,
      d.invoiceNumber ? `Invoice ${d.invoiceNumber} issued` : "Order invoiced",
    ),
  "order-status": (e, d) => erpOrder(e, `Order ${d.status}`),
  payment: (e, d) => {
    const amount = money(d.amount, d.currency);
    return erpOrder(
      e,
      d.paymentNumber
        ? `Payment ${d.paymentNumber} of ${amount} received`
        : `Payment of ${amount} received`,
    );
  },
  "price-publish": (e) =>
    row("Shared catalog prices", "Customer prices", publishDetails(e)),
  product: (e, d) =>
    row(
      d.sku ?? e.ref,
      "",
      d.changed
        .map((f) =>
          f === "name"
            ? `Name changed from "${d.previous?.name}" to "${d.name}"`
            : `Price changed from ${money(d.previous?.price)} to ${money(d.price)}`,
        )
        .join("; "),
    ),
  return: (e, d) => erpOrder(e, `Return order ${d.returnNumber} received`),
  shipment: (e) => erpOrder(e, "Order shipped"),
  stock: (e) => stockRow(e),
};

function publishDetails(e) {
  const done = [
    e.written ? `${COUNT.format(e.written)} written` : "",
    e.removed ? `${COUNT.format(e.removed)} removed` : "",
  ].filter(Boolean);
  if (done.length > 0) {
    return `Prices published: ${done.join(", ")}`;
  }
  const failed = e.failed ?? [];
  const erps = failed.filter((f) => !f.partnerId).length;
  const customers = new Set(
    failed.filter((f) => f.partnerId).map((f) => f.partnerId),
  ).size;
  const who = [
    erps ? counted(erps, "ERP", "ERPs") : "",
    customers ? counted(customers, "customer", "customers") : "",
  ].filter(Boolean);
  return who.length > 0
    ? `Prices not published for ${who.join(" and ")}`
    : "Prices published";
}

const NEEDS = {
  block: ["blocked"],
  contract: ["lines"],
  credit: ["creditLimit"],
  "credit-memo": ["creditMemoNumber"],
  hold: ["held"],
  "order-status": ["status"],
  payment: ["amount"],
  product: ["changed"],
  return: ["returnNumber"],
};

const hasAll = (data, names) =>
  names.every((name) => data[name] !== undefined && data[name] !== null);

function listed(words) {
  return words.length > 1
    ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
    : (words[0] ?? "");
}

const productSent = (done, e) =>
  e.outcome === "sent" && e.sent?.length
    ? `${done}: ${listed(e.sent)} sent`
    : done;

function stockSent(stock) {
  if (!stock?.length) {
    return "Stock changed";
  }
  const at = (line) => `${COUNT.format(line.quantity)} at ${line.name}`;
  return stock.length === 1
    ? `Stock changed to ${at(stock[0])}`
    : `Stock changed: ${stock.map(at).join(", ")}`;
}

function customersOf(customers = []) {
  if (customers.length === 0) {
    return "";
  }
  const noun = customers.length === 1 ? "Customer" : "Customers";
  return `${noun} ${customers.join(", ")}`;
}

const commerceDocument = (noun, erpSide) => (e) =>
  row(`${noun} ${e.ref}`, erpSide(e), `${noun} created`);

const OWN = {
  changed: (e) => {
    const done = CHANGE.exec(message(e));
    return row(
      commerceOrder(e.orderRef ?? e.ref),
      done ? salesOrder(done[2]) : "",
      done ? `Order ${done[1]}` : "Order changed",
    );
  },
  "company-saved": (e) =>
    row(
      e.company?.name ?? `Company ${e.ref}`,
      customersOf(e.customers),
      "Company saved",
    ),
  invoiced: commerceDocument("Invoice", (e) =>
    salesOrder(RECORDED_ON.exec(message(e))?.[1]),
  ),
  order: (e) => {
    const numbers = e.erpNumber ?? numbersIn(e, TOOK_PART);
    return row(
      commerceOrder(e.ref),
      salesOrders(numbers),
      "Order placed",
      notInErp(numbers, e.outcome),
    );
  },
  "product-changed": (e) => row(e.ref, "", productSent("Product changed", e)),
  "product-created": (e) => row(e.ref, "", productSent("Product created", e)),
  "product-deleted": (e) => row(e.ref, "", "Product deleted"),
  reset: (e) => {
    const what = RESET_WHAT.exec(message(e))?.[1]?.trim();
    return row("", "", what ? `Demo reset: ${what}` : "Demo reset");
  },
  returned: commerceDocument("Return", (e) => {
    const numbers = numbersIn(e, RETURN_ORDER);
    return numbers ? `Return order ${numbers}` : "";
  }),
  shipped: commerceDocument("Shipment", (e) =>
    salesOrder(RECORDED_ON.exec(message(e))?.[1]),
  ),
  "stock-changed": (e) => row(e.ref, "", stockSent(e.stock)),
};

export function recordFields(entry) {
  if (entry.direction === "from-erp") {
    const build = FROM_ERP[entry.kind];
    const data = entry.event?.data ?? {};
    if (
      !(build && (Array.isArray(data) || hasAll(data, NEEDS[entry.kind] ?? [])))
    ) {
      return null;
    }
    return build(entry, data);
  }
  const build = OWN[entry.kind];
  return build ? build(entry) : null;
}

export function recordLine({ commerce, details, erp }) {
  return [details, commerce || erp].filter(Boolean).join(": ");
}
