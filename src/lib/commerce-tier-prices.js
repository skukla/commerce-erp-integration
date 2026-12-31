import { commerceClient } from "#lib/commerce";

export const ALL_WEBSITES = 0;
const CUSTOM_CATALOG = 0;

const byGroup = (groupId) => ({
  searchParams: {
    "searchCriteria[filter_groups][0][filters][0][condition_type]": "eq",
    "searchCriteria[filter_groups][0][filters][0][field]": "customer_group_id",
    "searchCriteria[filter_groups][0][filters][0][value]": String(groupId),
  },
});

export async function sharedCatalogGroupOf(params, companyId) {
  const client = await commerceClient(params);
  const company = await client.get(`company/${companyId}`).json();
  const groupId = Number(company.customer_group_id);
  const catalogs =
    (await client.get("sharedCatalog", byGroup(groupId)).json()).items ?? [];
  const custom = catalogs.find(
    (c) =>
      Number(c.type) === CUSTOM_CATALOG &&
      Number(c.customer_group_id) === groupId,
  );
  if (!custom) {
    const why =
      catalogs.length > 0
        ? `its customer group ${groupId} is the public catalog's`
        : `no shared catalog uses its customer group ${groupId}`;
    return {
      skip: `company ${companyId} has no custom shared catalog (${why})`,
    };
  }
  const group = await client.get(`customerGroups/${groupId}`).json();
  return {
    customerGroup: group.code,
    customerGroupId: groupId,
    sharedCatalogId: custom.id,
  };
}

function refusal(result) {
  const values = Object.values(result.parameters ?? {});
  let next = 0;
  return String(result.message ?? "refused").replace(/%\w+/gu, (name) => {
    const value = next < values.length ? String(values[next]) : name;
    next += 1;
    return value;
  });
}

function throwOnRefusals(results) {
  const refused = Array.isArray(results) ? results : [];
  if (refused.length > 0) {
    throw new Error(
      `Commerce refused ${refused.length} tier price(s): ${refused.map(refusal).join("; ")}`,
    );
  }
}

export async function tierPricesOf(params, skus) {
  if (skus.length === 0) {
    return [];
  }
  const client = await commerceClient(params);
  return client
    .post("products/tier-prices-information", { json: { skus } })
    .json();
}

export async function writeTierPrices(params, prices) {
  if (prices.length === 0) {
    return;
  }
  const client = await commerceClient(params);
  throwOnRefusals(
    await client.post("products/tier-prices", { json: { prices } }).json(),
  );
}

export async function deleteTierPrices(params, prices) {
  if (prices.length === 0) {
    return;
  }
  const client = await commerceClient(params);
  throwOnRefusals(
    await client
      .post("products/tier-prices-delete", { json: { prices } })
      .json(),
  );
}

export function revertTierPrice(params, entry) {
  const row = (value) => ({
    customer_group: entry.customerGroup,
    price: value.price,
    price_type: value.priceType ?? "fixed",
    quantity: Number(entry.quantity),
    sku: entry.id,
    website_id: Number(entry.websiteId),
  });
  return entry.before
    ? writeTierPrices(params, [row(entry.before)])
    : deleteTierPrices(params, [row(entry.after)]);
}
