import { paramsForErp } from "#adapters/contract";
import { erpRequest } from "#lib/erp";

export const AVAILABILITY_TIMEOUT_MS = 4000;

function qtyOf(line) {
  return Number(line.qty_ordered ?? line.qty) || 0;
}

export function askLines(lines) {
  return lines
    .filter((line) => !line.parent_item_id && line.sku)
    .map((line) => ({ qty: qtyOf(line), sku: line.sku }));
}

export async function availabilityOf(
  params,
  erp,
  lines,
  timeoutMs = AVAILABILITY_TIMEOUT_MS,
) {
  const res = await erpRequest(paramsForErp(params, erp), "products", {
    body: { lines: askLines(lines) },
    method: "POST",
    path: "/availability",
    timeoutMs,
  });
  if (!res.ok) {
    throw new Error(`the ERP answered ${res.status}`);
  }
  return res.data.lines ?? [];
}
