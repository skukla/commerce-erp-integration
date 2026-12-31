const FIELDS = Object.freeze([
  ["credit_limit", "creditLimit"],
  ["exposure", "exposure"],
  ["available", "available"],
]);

export function attributeCode(erpId, field) {
  return `erp_${String(erpId)
    .replace(/[^a-z0-9]+/giu, "_")
    .toLowerCase()}_${field}`;
}

function withErpValues(attributes, erpId, values) {
  const next = attributes.map((a) => ({ ...a }));
  for (const [field, key] of FIELDS) {
    const value = values[key];
    if (
      value === undefined ||
      value === null ||
      !Number.isFinite(Number(value))
    ) {
      continue;
    }
    const code = attributeCode(erpId, field);
    const existing = next.find((a) => a.attribute_code === code);
    if (existing) {
      existing.value = String(Number(value));
    } else {
      next.push({ attribute_code: code, value: String(Number(value)) });
    }
  }
  return next;
}

function totalLimit(attributes, erps) {
  return erps.reduce((sum, erp) => {
    const code = attributeCode(erp.id, "credit_limit");
    const found = attributes.find((a) => a.attribute_code === code);
    return sum + (found ? Number(found.value) || 0 : 0);
  }, 0);
}

export function withoutErp(attributes, erpId) {
  const codes = new Set(FIELDS.map(([field]) => attributeCode(erpId, field)));
  return attributes.filter((a) => !codes.has(a.attribute_code));
}

export function heldLimit(attributes, erps) {
  const holding = erps.filter((erp) =>
    attributes.some(
      (a) => a.attribute_code === attributeCode(erp.id, "credit_limit"),
    ),
  );
  return holding.length > 0 ? totalLimit(attributes, holding) : null;
}

export async function applyErpCredit(params, credit, deps) {
  const { companyId, erpId } = credit;
  const company = await deps.getCompany(params, companyId);
  const before = company?.custom_attributes ?? [];
  const after = withErpValues(before, erpId, credit);
  await deps.setCompanyCustomAttributes(params, companyId, after);
  await deps.recordCompanyWrite({
    after,
    before,
    companyId,
    erpId,
    field: "customAttributes",
  });
  const total = totalLimit(after, deps.erps);
  const record = await deps.getCompanyCredit(params, companyId);
  await deps.setCompanyCreditLimit(params, record.id, companyId, total);
  await deps.recordCompanyWrite({
    after: total,
    before: Number(record.credit_limit ?? 0),
    companyId,
    erpId,
    extra: { creditId: record.id },
    field: "creditLimit",
  });
  return { total };
}
