import { commerceClient } from "#lib/commerce";

const PENDING_STATE = "new";
const NAME_MATCHES = 10;
const WILDCARDS = /[%_]/gu;

export async function pendingOrderStatuses(params) {
  const client = await commerceClient(params);
  const statuses = await client.get("order-statuses").json();
  if (!Array.isArray(statuses)) {
    return [];
  }
  return statuses
    .filter((entry) => entry.state === PENDING_STATE && !entry.default)
    .map((entry) => ({
      label: String(entry.label ?? entry.status),
      value: String(entry.status),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function findCompaniesByName(params, text) {
  const client = await commerceClient(params);
  const plain = String(text).trim().replace(WILDCARDS, "");
  const page = await client
    .get("company/", {
      searchParams: {
        "searchCriteria[currentPage]": "1",
        "searchCriteria[filter_groups][0][filters][0][condition_type]": "like",
        "searchCriteria[filter_groups][0][filters][0][field]": "company_name",
        "searchCriteria[filter_groups][0][filters][0][value]": `%${plain}%`,
        "searchCriteria[pageSize]": String(NAME_MATCHES),
      },
    })
    .json();
  return (page?.items ?? []).map((company) => ({
    id: String(company.id),
    name: String(company.company_name ?? ""),
  }));
}
