import { commerceClient, readAllPages } from "#lib/commerce";

export async function readStoreStructure(params) {
  const client = await commerceClient(params);
  const [websites, storeGroups, storeViews] = await Promise.all([
    client.get("store/websites").json(),
    client.get("store/storeGroups").json(),
    client.get("store/storeViews").json(),
  ]);
  return {
    storeGroups: storeGroups ?? [],
    storeViews: storeViews ?? [],
    websites: websites ?? [],
  };
}

export async function orderIdsInViews(params, viewIds) {
  if (viewIds.length === 0) {
    return [];
  }
  const client = await commerceClient(params);
  const orders = await readAllPages(client, "orders", {
    fields: "items[entity_id,store_id],total_count",
    "searchCriteria[filter_groups][0][filters][0][condition_type]": "in",
    "searchCriteria[filter_groups][0][filters][0][field]": "store_id",
    "searchCriteria[filter_groups][0][filters][0][value]": viewIds.join(","),
  });
  return orders.map((order) => String(order.entity_id));
}
