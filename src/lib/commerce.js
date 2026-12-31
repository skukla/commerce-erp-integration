import { getCommerceClient } from "@adobe/aio-commerce-lib-app";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

export const COMPANY_STATUS = {
  APPROVED: 1,
  BLOCKED: 3,
  PENDING: 0,
  REJECTED: 2,
};

const PAGE_SIZE = 100;

export const COMMERCE_TIMEOUT_MS = 30_000;
export const COMMERCE_FETCH_OPTIONS = { timeout: COMMERCE_TIMEOUT_MS };

export function commerceClient(params) {
  return getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
}

export async function customerCompanyId(params, customerId) {
  const client = await commerceClient(params);
  const customer = await client.get(`customers/${Number(customerId)}`).json();
  const companyId =
    customer?.extension_attributes?.company_attributes?.company_id;
  return companyId === undefined || companyId === null
    ? null
    : String(companyId);
}

function searchParams(page, pageSize, extra = {}) {
  return {
    "searchCriteria[currentPage]": String(page),
    "searchCriteria[pageSize]": String(pageSize),
    ...extra,
  };
}

export async function readAllPages(client, path, extra = {}) {
  const items = [];
  let page = 1;
  let total = Number.POSITIVE_INFINITY;
  while (items.length < total) {
    // biome-ignore lint/performance/noAwaitInLoops: sequential paging
    const data = await client
      .get(path, { searchParams: searchParams(page, PAGE_SIZE, extra) })
      .json();
    const batch = data.items ?? [];
    items.push(...batch);
    total = Number(data.total_count ?? items.length);
    if (batch.length === 0) {
      break;
    }
    page += 1;
  }
  return items;
}

export async function listSources(params) {
  const client = await commerceClient(params);
  let sources;
  try {
    sources = await readAllPages(client, "inventory/sources");
  } catch (error) {
    if (error.response?.status === 404) {
      return new Map();
    }
    throw error;
  }
  return new Map(sources.map((source) => [source.source_code, source.name]));
}

async function creditOf(client, companyId) {
  try {
    return await client.get(`companyCredits/company/${companyId}`).json();
  } catch {
    return null;
  }
}

async function adminWebsiteOf(client, company) {
  if (!company.super_user_id) {
    return null;
  }
  try {
    const admin = await client.get(`customers/${company.super_user_id}`).json();
    return admin?.website_id === undefined || admin.website_id === null
      ? null
      : Number(admin.website_id);
  } catch {
    return null;
  }
}

async function companyRow(client, company) {
  const [credit, websiteId] = await Promise.all([
    creditOf(client, company.id),
    adminWebsiteOf(client, company),
  ]);
  return {
    blocked: Number(company.status) === COMPANY_STATUS.BLOCKED,
    creditId: credit?.id ?? null,
    creditLimit: credit ? Number(credit.credit_limit ?? 0) : null,
    customerGroupId: company.customer_group_id,
    email: company.company_email ?? null,
    id: company.id,
    legalAddress: legalAddressOf(company),
    legalName: company.legal_name ?? null,
    name: company.company_name,
    resellerId: company.reseller_id ?? null,
    status: company.status,
    vatTaxId: company.vat_tax_id ?? null,
    websiteId,
  };
}

export async function readCompanyRow(params, companyId) {
  const client = await commerceClient(params);
  const company = await client.get(`company/${Number(companyId)}`).json();
  return companyRow(client, company);
}

function legalAddressOf(company) {
  let street = [];
  if (Array.isArray(company.street)) {
    street = company.street.filter(Boolean);
  } else if (company.street) {
    street = [String(company.street)];
  }
  const address = {
    city: company.city ?? null,
    countryId: company.country_id ?? null,
    postcode: company.postcode ?? null,
    region: company.region ?? null,
    street,
    telephone: company.telephone ?? null,
  };
  const empty =
    street.length === 0 &&
    !address.city &&
    !address.countryId &&
    !address.postcode &&
    !address.region &&
    !address.telephone;
  return empty ? null : address;
}

export async function listWebsites(params) {
  const client = await commerceClient(params);
  const sites = await client.get("store/websites").json();
  return (sites ?? [])
    .filter((site) => site.code !== "admin")
    .map((site) => ({ code: site.code, id: Number(site.id), name: site.name }));
}

const websiteOfStore = new Map();
const websiteCodeById = new Map();

async function websiteCodes(params) {
  if (websiteCodeById.size === 0) {
    for (const site of await listWebsites(params)) {
      websiteCodeById.set(site.id, site.code);
    }
  }
  return websiteCodeById;
}

function websiteCodesOfProduct(product, codeById) {
  return (product?.extension_attributes?.website_ids ?? [])
    .map((id) => codeById.get(Number(id)))
    .filter(Boolean);
}

export async function websiteCodesOf(params, sku) {
  const client = await commerceClient(params);
  const [product, codeById] = await Promise.all([
    client.get(`products/${encodeURIComponent(sku)}`).json(),
    websiteCodes(params),
  ]);
  return websiteCodesOfProduct(product, codeById);
}

export async function websiteCodeOfStore(params, storeId) {
  if (websiteOfStore.size === 0) {
    const client = await commerceClient(params);
    const [views, websites] = await Promise.all([
      client.get("store/storeViews").json(),
      listWebsites(params),
    ]);
    const codeById = new Map(websites.map((site) => [site.id, site.code]));
    for (const view of views ?? []) {
      websiteOfStore.set(
        Number(view.id),
        codeById.get(Number(view.website_id)),
      );
    }
  }
  return websiteOfStore.get(Number(storeId));
}

export async function sourceCodesOf(params, sku) {
  const client = await commerceClient(params);
  const items = await readAllPages(client, "inventory/source-items", {
    "searchCriteria[filter_groups][0][filters][0][field]": "sku",
    "searchCriteria[filter_groups][0][filters][0][value]": String(sku),
  });
  return items.map((item) => item.source_code);
}

export async function warehousesOfSku(params, sku) {
  const client = await commerceClient(params);
  const [items, names] = await Promise.all([
    readAllPages(client, "inventory/source-items", {
      "searchCriteria[filter_groups][0][filters][0][field]": "sku",
      "searchCriteria[filter_groups][0][filters][0][value]": String(sku),
    }),
    listSources(params),
  ]);
  return items.map((item) => ({
    code: item.source_code,
    name: names.get(item.source_code) || item.source_code,
    quantity: Math.max(0, Math.round(Number(item.quantity ?? 0))),
  }));
}

export async function skusForProductIds(params, productIds) {
  const client = await commerceClient(params);
  const items = await readAllPages(client, "products", {
    "searchCriteria[filter_groups][0][filters][0][condition_type]": "in",
    "searchCriteria[filter_groups][0][filters][0][field]": "entity_id",
    "searchCriteria[filter_groups][0][filters][0][value]": productIds.join(","),
  });
  return items.map((product) => product.sku);
}

export async function transferAllStock(params, skus, from, to) {
  const client = await commerceClient(params);
  return client
    .post("inventory/bulk-product-source-transfer", {
      json: {
        destinationSource: to,
        originSource: from,
        skus,
        unassignFromOrigin: true,
      },
    })
    .json();
}

export async function transferSomeStock(params, items, from, to) {
  const client = await commerceClient(params);
  return client
    .post("inventory/bulk-partial-source-transfer", {
      json: {
        destinationSourceCode: to,
        items,
        originSourceCode: from,
      },
    })
    .json();
}

export async function productAttributes(params, sku) {
  const client = await commerceClient(params);
  const product = await client
    .get(`products/${encodeURIComponent(sku)}`)
    .json();
  return attributesOf(product);
}

function attributesOf(product) {
  return Object.fromEntries(
    (product?.custom_attributes ?? []).map((a) => [a.attribute_code, a.value]),
  );
}

export function skuLists(skus) {
  const listable = [...new Set(skus.map(String))].filter(
    (sku) => !sku.includes(","),
  );
  const lists = [];
  for (let i = 0; i < listable.length; i += PAGE_SIZE) {
    lists.push(listable.slice(i, i + PAGE_SIZE));
  }
  return lists;
}

export const skuIn = (list) => ({
  "searchCriteria[filter_groups][0][filters][0][condition_type]": "in",
  "searchCriteria[filter_groups][0][filters][0][field]": "sku",
  "searchCriteria[filter_groups][0][filters][0][value]": list.join(","),
});

export async function productAttributesOfSkus(params, skus) {
  const client = await commerceClient(params);
  const found = new Map();
  for (const list of skuLists(skus)) {
    // biome-ignore lint/performance/noAwaitInLoops: one search at a time on a slow store
    const products = await readAllPages(client, "products", skuIn(list));
    for (const product of products) {
      found.set(product.sku, attributesOf(product));
    }
  }
  return found;
}

export async function websiteCodesOfSkus(params, skus) {
  const client = await commerceClient(params);
  const codeById = await websiteCodes(params);
  const found = new Map();
  for (const list of skuLists(skus)) {
    // biome-ignore lint/performance/noAwaitInLoops: one search at a time on a slow store
    const products = await readAllPages(client, "products", skuIn(list));
    for (const product of products) {
      found.set(product.sku, websiteCodesOfProduct(product, codeById));
    }
  }
  return found;
}

export async function skuForProductId(params, productId) {
  const client = await commerceClient(params);
  const data = await client
    .get("products", {
      searchParams: {
        "searchCriteria[filter_groups][0][filters][0][field]": "entity_id",
        "searchCriteria[filter_groups][0][filters][0][value]":
          String(productId),
        "searchCriteria[pageSize]": "1",
      },
    })
    .json();
  return data.items?.[0]?.sku ?? null;
}

export async function variantsOfProduct(params, productId) {
  const parentSku = await skuForProductId(params, productId);
  if (!parentSku) {
    return { parentSku: null, skus: [] };
  }
  const client = await commerceClient(params);
  const children = await client
    .get(`configurable-products/${encodeURIComponent(parentSku)}/children`)
    .json();
  return { parentSku, skus: (children ?? []).map((child) => child.sku) };
}

export async function getProduct(params, sku) {
  const client = await commerceClient(params);
  try {
    return await client.get(`products/${encodeURIComponent(sku)}`).json();
  } catch (error) {
    if (error.response?.status === 404) {
      return null;
    }
    throw error;
  }
}

export async function getCompany(params, companyId) {
  const client = await commerceClient(params);
  return client.get(`company/${companyId}`).json();
}

export async function getCompanyCredit(params, companyId) {
  const client = await commerceClient(params);
  return client.get(`companyCredits/company/${companyId}`).json();
}

export async function setCompanyStatus(params, companyId, status) {
  const client = await commerceClient(params);
  const company = await client.get(`company/${companyId}`).json();
  return client
    .put(`company/${companyId}`, {
      json: { company: { ...company, id: companyId, status } },
    })
    .json();
}

export async function setCompanyCustomAttributes(
  params,
  companyId,
  attributes,
) {
  const client = await commerceClient(params);
  return client
    .post("company/setCustomAttributes", {
      json: { company_id: String(companyId), custom_attributes: attributes },
    })
    .json();
}

export async function setCompanyCreditLimit(
  params,
  creditId,
  companyId,
  creditLimit,
) {
  const client = await commerceClient(params);
  const current = await client.get(`companyCredits/${creditId}`).json();
  return client
    .put(`companyCredits/${creditId}`, {
      json: {
        creditLimit: {
          company_id: companyId,
          credit_limit: creditLimit,
          currency_code: current.currency_code,
          id: creditId,
        },
      },
    })
    .json();
}

export async function setProductName(params, sku, name) {
  const client = await commerceClient(params);
  return client
    .put(`products/${encodeURIComponent(sku)}`, {
      json: { product: { name, sku } },
    })
    .json();
}

export async function setProductPrice(params, sku, price) {
  const client = await commerceClient(params);
  return client
    .put(`products/${encodeURIComponent(sku)}`, {
      json: { product: { price, sku } },
    })
    .json();
}

export async function setStock(params, sku, quantity, sourceCode = "default") {
  const client = await commerceClient(params);
  return client
    .post("inventory/source-items", {
      json: {
        sourceItems: [
          {
            quantity,
            sku,
            source_code: sourceCode,
            status: quantity > 0 ? 1 : 0,
          },
        ],
      },
    })
    .json();
}

export async function setExtOrderId(params, orderId, value) {
  const client = await commerceClient(params);
  return client
    .post("orders", {
      json: { entity: { entity_id: Number(orderId), ext_order_id: value } },
    })
    .json();
}

export function clearExtOrderId(params, orderId) {
  return setExtOrderId(params, orderId, "");
}

export async function getOrderByIncrementId(params, incrementId) {
  const client = await commerceClient(params);
  const data = await client
    .get("orders", {
      searchParams: searchParams(1, 1, {
        "searchCriteria[filter_groups][0][filters][0][field]": "increment_id",
        "searchCriteria[filter_groups][0][filters][0][value]":
          String(incrementId),
      }),
    })
    .json();
  return data.items?.[0] ?? null;
}

export async function findOrderByIncrementId(params, incrementId) {
  const order = await getOrderByIncrementId(params, incrementId);
  if (!order) {
    return null;
  }
  return {
    entityId: Number(order.entity_id),
    extOrderId: order.ext_order_id || null,
    payment: order.payment ?? null,
    storeId: Number(order.store_id),
  };
}

export async function unholdIfHeld(params, orderId) {
  const client = await commerceClient(params);
  const order = await client.get(`orders/${orderId}`).json();
  if (order?.state !== "holded") {
    return false;
  }
  await client.post(`orders/${orderId}/unhold`);
  return true;
}

export const orders = {
  cancel: async (params, orderId) =>
    (await commerceClient(params)).post(`orders/${orderId}/cancel`).json(),
  comment: async (params, orderId, comment, status) =>
    (await commerceClient(params))
      .post(`orders/${orderId}/comments`, {
        json: {
          statusHistory: {
            comment,
            is_customer_notified: 0,
            is_visible_on_front: 0,
            ...(status ? { status } : {}),
          },
        },
      })
      .json(),
  get: async (params, orderId) =>
    (await commerceClient(params)).get(`orders/${orderId}`).json(),
  invoice: async (params, orderId) =>
    (await commerceClient(params))
      .post(`order/${orderId}/invoice`, {
        json: { capture: true, notify: false },
      })
      .json(),
  ship: async (params, orderId, items, comment) =>
    (await commerceClient(params))
      .post(`order/${orderId}/ship`, {
        json: {
          comment: { comment, is_visible_on_front: 0 },
          items,
          notify: false,
        },
      })
      .json(),
};
