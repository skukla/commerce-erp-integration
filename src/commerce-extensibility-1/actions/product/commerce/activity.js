export const CREATE_SENDS = Object.freeze(["name", "price"]);

export const SAVE_SENDS = Object.freeze(["name", "price", "stock"]);

export function activityOf(row, result, sent) {
  const product = `Product ${row.sku}`;
  if (!result.success) {
    return {
      message: `${product}: not sent to the ERP: ${result.message}`,
      outcome: "failed",
    };
  }
  const to = result.erp?.name ?? "the ERP";
  const rest = sent.includes("stock") ? ", price and stock" : " and price";
  return {
    message: `${product}: told ${to} its name ("${row.name}")${rest}.`,
    outcome: "sent",
    sent: [...sent],
    ...(result.erp ? { erpIds: [result.erp.id] } : {}),
  };
}
