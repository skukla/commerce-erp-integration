import { paramsForErp } from "#adapters/contract";
import { withErpSettings } from "#lib/erp-settings";
import { sendOrderToErp } from "#lib/order-sync";

export function sendPart(params, part, deps) {
  if (!part.shared) {
    return sendOrderToErp(params, part.order, deps);
  }
  const ownDeps = {
    ...deps,
    settingsFor: async (storeId, logger) =>
      withErpSettings(
        await deps.settingsFor(storeId, logger),
        part.erp,
        deps.websiteCodeOf
          ? await deps.websiteCodeOf(params, storeId).catch(() => undefined)
          : undefined,
      ),
  };
  return sendOrderToErp(
    paramsForErp(params, part.erp),
    { ...part.order, items: part.lines },
    ownDeps,
    {
      erpId: part.erp.id,
      shared: true,
      shipping: part.shipping,
    },
  );
}

const OUTCOMES = Object.freeze({
  cancel: () => ["cancelled", "canceled in the ERP"],
  hold: (data) =>
    data.held
      ? ["held", "on credit hold in the ERP"]
      : ["sent", "credit hold released in the ERP"],
  invoice: () => ["invoiced", "invoiced in the ERP"],
  "order-status": (data) =>
    data.status === "canceled"
      ? ["cancelled", "canceled in the ERP"]
      : [
          String(data.status || "sent"),
          `${data.status || "updated"} in the ERP`,
        ],
  shipment: () => ["shipped", "shipped by the ERP"],
});

export function readOutcome(event) {
  const read = OUTCOMES[event?.type];
  if (!read) {
    return null;
  }
  const data = event.data ?? {};
  const [outcome, words] = read(data);
  const reason =
    typeof data.reason === "string" && data.reason ? `: ${data.reason}` : "";
  return {
    erpNumber: data.erpNumber,
    message: `ERP sales order ${data.erpNumber} ${words}${reason}.`,
    outcome,
    statusCode: 200,
  };
}
