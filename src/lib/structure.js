const PREFIX = /^[A-Z0-9]{1,6}$/u;
const EXT_ORDER_ID = /^(?:([A-Z0-9]{1,6})-)?(\d{10})$/u;
const FALLBACK_PREFIX = "ERP";
const DERIVED_LENGTH = 4;

export function orderPrefix(settings, params) {
  const set = settings?.structure_order_prefix;
  if (typeof set === "string" && PREFIX.test(set)) {
    return set;
  }
  const derived = String(params?.ERP_DISPLAY_NAME ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, "")
    .slice(0, DERIVED_LENGTH);
  return derived || FALLBACK_PREFIX;
}

export const withPrefix = (number, prefix) => `${prefix}-${number}`;

export function splitExtOrderId(extOrderId) {
  const text = typeof extOrderId === "string" ? extOrderId.trim() : "";
  if (!text) {
    return { number: null, prefix: null };
  }
  const match = EXT_ORDER_ID.exec(text);
  if (!match) {
    return { number: null, prefix: null };
  }
  return { number: match[2], prefix: match[1] ?? null };
}

export function salesOrgOf(settings) {
  const salesOrg =
    typeof settings?.structure_sales_org === "string" &&
    settings.structure_sales_org
      ? settings.structure_sales_org
      : "1000";
  const name = settings?.structure_sales_org_name;
  return typeof name === "string" && name
    ? { salesOrg, salesOrgName: name }
    : { salesOrg };
}

export const OWNS = Object.freeze({
  ALL: "all",
  ATTRIBUTE: "attribute",
  WEBSITES: "websites",
});

export const PRODUCT_MODES = Object.freeze([OWNS.ALL, OWNS.ATTRIBUTE]);

const codesOf = (text) =>
  String(text ?? "")
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

function attributeOf(text) {
  const at = String(text ?? "").indexOf("=");
  if (at <= 0) {
    return null;
  }
  return {
    code: text.slice(0, at).trim(),
    value: text.slice(at + 1).trim(),
  };
}

export function ownershipProblem(values) {
  const mode = values?.structure_owns;
  if (
    mode === OWNS.ATTRIBUTE &&
    !attributeOf(values.structure_owns_attribute)
  ) {
    return "structure_owns_attribute must name the attribute and value that mark this ERP's products, as erp_owner=ACME";
  }
  if (
    mode === OWNS.WEBSITES &&
    codesOf(values.structure_owns_websites).length === 0
  ) {
    return "structure_owns_websites must name at least one website";
  }
  return null;
}

export function ownershipFilter(settings) {
  const mode = settings?.structure_owns || OWNS.ALL;
  if (mode === OWNS.WEBSITES) {
    const codes = new Set(codesOf(settings?.structure_owns_websites));
    return {
      describe: `products sold on ${codes.size ? [...codes].join(", ") : "no website (the setting is blank)"}`,
      mode,
      owns: (product) =>
        (product.websiteCodes ?? []).some((code) => codes.has(code)),
    };
  }
  if (mode === OWNS.ATTRIBUTE) {
    const attribute = attributeOf(settings?.structure_owns_attribute);
    return {
      describe: attribute
        ? `products whose ${attribute.code} is ${attribute.value}`
        : "products whose attribute names this ERP (the setting is blank)",
      mode,
      owns: (product) =>
        Boolean(attribute) &&
        String(product.customAttributes?.[attribute.code] ?? "") ===
          attribute.value,
    };
  }
  return { describe: "every product", mode: OWNS.ALL, owns: () => true };
}

export async function ownsLine(
  params,
  { sku, websiteCode },
  settings,
  readers,
) {
  const filter = ownershipFilter(settings);
  if (filter.mode === OWNS.ALL) {
    return true;
  }
  if (filter.mode === OWNS.WEBSITES) {
    return filter.owns({
      websiteCodes: websiteCode
        ? [websiteCode]
        : await readers.websiteCodesOf(params, sku),
    });
  }
  return filter.owns({
    customAttributes: await readers.productAttributes(params, sku),
  });
}

export function ownsSku(params, sku, settings, readers) {
  return ownsLine(params, { sku }, settings, readers);
}
