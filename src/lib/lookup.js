const WEBSITE_ACCOUNT = {
  0: "Pending approval",
  1: "Active",
  2: "Rejected",
  3: "Closed",
};

const ERP_WEBSITE_ACCOUNT = { active: "Active", closed: "Closed" };

const CREDIT_BLOCK = {
  all: "Stop all",
  invoicing: "Stop invoicing",
  open: "None",
  shipping: "Stop shipping",
};

const text = (value) =>
  value === undefined || value === null || value === "" ? null : String(value);

function sourcesText(commerce, sourceCodes) {
  if (!commerce) {
    return null;
  }
  return sourceCodes.length > 0
    ? `in sources ${sourceCodes.join(", ")}`
    : "in no source";
}

function productStatus(commerce) {
  if (!commerce) {
    return null;
  }
  return Number(commerce.status) === 1 ? "enabled" : "disabled";
}

export function productLookup({ commerce, erp, sku, sourceCodes = [] }) {
  const rows = [
    { commerce: text(commerce?.name), erp: text(erp?.name), label: "Name" },
    {
      commerce: text(commerce?.type_id),
      erp: erp ? `${erp.type}${erp.unit ? ` · ${erp.unit}` : ""}` : null,
      label: "Type",
    },
    {
      commerce: text(commerce?.price),
      erp: text(erp?.listPrice),
      label: "Price",
    },
    {
      commerce: productStatus(commerce),
      erp: text(erp?.salesStatus),
      label: "Status",
    },
    {
      commerce: sourcesText(commerce, sourceCodes),
      erp: erp
        ? (erp.warehouses ?? [])
            .map((w) => `${w.code} ${w.quantity}`)
            .join(", ") || "no stock"
        : null,
      label: "Stock",
    },
    {
      commerce: null,
      erp: erp
        ? `${erp.stock ?? 0} on hand · ${erp.committed ?? 0} committed · ${erp.available ?? erp.stock ?? 0} available`
        : null,
      label: "Availability",
    },
  ];
  return {
    erpHash: erp
      ? `#products?open=${encodeURIComponent(erp.sku ?? sku)}`
      : null,
    found: { commerce: Boolean(commerce), erp: Boolean(erp) },
    key: sku,
    kind: "product",
    rows,
  };
}

export function companyLookup({ commerce, companyId, credit, erp }) {
  const erpCredit = erp?.credit ?? null;
  const rows = [
    {
      commerce: text(commerce?.company_name),
      erp: erp ? `${erp.name} (${erp.id})` : null,
      label: "Name",
    },
    {
      commerce: commerce
        ? (WEBSITE_ACCOUNT[Number(commerce.status)] ?? String(commerce.status))
        : null,
      erp: erp
        ? (ERP_WEBSITE_ACCOUNT[erp.websiteAccount] ?? text(erp.websiteAccount))
        : null,
      label: "Website account",
    },
    {
      commerce: null,
      erp: erp ? (CREDIT_BLOCK[erp.blocking] ?? text(erp.blocking)) : null,
      label: "Credit block",
    },
    {
      commerce: credit
        ? `${credit.credit_limit}${credit.currency_code ? ` ${credit.currency_code}` : ""}`
        : null,
      erp: text(erp?.creditLimit ?? erpCredit?.limit),
      label: "Credit limit",
    },
    {
      commerce:
        credit && credit.balance !== undefined
          ? `balance ${credit.balance}`
          : null,
      erp: erpCredit
        ? `exposure ${erpCredit.exposure} · available ${erpCredit.available}`
        : null,
      label: "Credit position",
    },
    {
      commerce: text(commerce?.legal_name),
      erp: text(erp?.legalName),
      label: "Legal name",
    },
    {
      commerce: text(commerce?.vat_tax_id),
      erp: text(erp?.vatTaxId),
      label: "VAT / tax id",
    },
    { commerce: null, erp: text(erp?.paymentTerms), label: "Payment terms" },
    {
      commerce: null,
      erp:
        Array.isArray(erp?.salesOrgs) && erp.salesOrgs.length > 0
          ? erp.salesOrgs.join(", ")
          : null,
      label: "Sales organizations",
    },
  ];
  return {
    erpHash: erp ? `#partners?open=${encodeURIComponent(erp.id)}` : null,
    found: { commerce: Boolean(commerce), erp: Boolean(erp) },
    key: String(companyId),
    kind: "company",
    rows,
  };
}
