import { paramsForErp } from "#adapters/contract";
import { erpById, eventErpId } from "#lib/erps";
import { ownersOf } from "#router/ownership";

export function paramsOfErp(params, erps, id) {
  if (erps.length <= 1) {
    return params;
  }
  const entry = erpById(erps, id);
  return entry ? paramsForErp(params, entry) : null;
}

export function paramsOfEvent(params, erps, erpId) {
  const id = eventErpId(erps, erpId);
  return id ? paramsOfErp(params, erps, id) : null;
}

export const UNATTRIBUTED =
  "with several ERPs the event must name a listed ERP (erpId)";

export async function ownerOfSku(params, sku, erps, ownsSku) {
  const owners = await ownersOf(params, sku, erps, ownsSku);
  return owners.length === 1 ? erpById(erps, owners[0]) : null;
}

export function stockErpOf(params, erps, ownsSku) {
  if (erps.length <= 1) {
    return async () => ({ id: eventErpId(erps), params });
  }
  const unownedId = eventErpId(erps);
  const unowned = unownedId
    ? { id: unownedId, params: paramsOfErp(params, erps, unownedId) }
    : null;
  return async (sku) => {
    const owner = await ownerOfSku(params, sku, erps, ownsSku);
    return owner
      ? { id: owner.id, params: paramsForErp(params, owner) }
      : unowned;
  };
}

export async function ownerParamsOf(
  params,
  sku,
  { erps, ownsSku, settingsFor },
) {
  if (erps.length <= 1) {
    return (await ownsSku(params, sku, await settingsFor(null)))
      ? { params }
      : { skip: `${sku} is not this ERP's product` };
  }
  const owner = await ownerOfSku(params, sku, erps, ownsSku);
  return owner
    ? { ownerId: owner.id, params: paramsForErp(params, owner) }
    : { skip: `no one ERP owns ${sku}` };
}

export function ownerWithParams(erps, ownsSku) {
  if (erps.length <= 1) {
    return;
  }
  return async (params, sku) => {
    const owner = await ownerOfSku(params, sku, erps, ownsSku);
    return owner
      ? { id: owner.id, name: owner.name, params: paramsForErp(params, owner) }
      : null;
  };
}
