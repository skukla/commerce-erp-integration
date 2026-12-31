import {
  getImsAuthProvider,
  resolveImsAuthParams,
} from "@adobe/aio-commerce-sdk/auth";

const TOKEN_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 8000;
const tokenCache = new Map();
const TRAILING_SLASHES = /\/+$/u;

export function erpBaseUrl(params) {
  const base = String(params.ERP_BASE_URL || "").replace(TRAILING_SLASHES, "");
  if (!base) {
    throw new Error(
      "ERP_BASE_URL is not set: the ERP component must be deployed first",
    );
  }
  return base;
}

export async function erpAuthHeaders(params) {
  const auth = resolveImsAuthParams(params);
  const cached = tokenCache.get(auth.clientId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.headers;
  }
  const headers = {
    ...(await getImsAuthProvider(auth).getHeaders()),
    "x-gw-ims-org-id": auth.imsOrgId,
  };
  tokenCache.set(auth.clientId, {
    expiresAt: Date.now() + TOKEN_TTL_MS,
    headers,
  });
  return headers;
}

export function resetErpTokenCache() {
  tokenCache.clear();
}

export async function erpRequest(
  params,
  action,
  { method = "GET", path = "", body, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const url = `${erpBaseUrl(params)}/${action}${path}`;
  const headers = {
    "Content-Type": "application/json",
    ...(await erpAuthHeaders(params)),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers,
      method,
      signal: controller.signal,
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { errorMessage: text };
    }
    return { data, ok: response.ok, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

export const erp = {
  createOrder: (params, order, timeoutMs) =>
    erpRequest(params, "orders", { body: order, method: "POST", timeoutMs }),
  fromCommerce: {
    cancel: (params, number, body) =>
      erpRequest(params, "orders", {
        body,
        method: "POST",
        path: `/${number}/cancel`,
      }),
    hold: (params, number, body) =>
      erpRequest(params, "orders", {
        body,
        method: "POST",
        path: `/${number}/credit/hold`,
      }),
    invoice: (params, number, body) =>
      erpRequest(params, "orders", {
        body,
        method: "POST",
        path: `/${number}/external-invoice`,
      }),
    release: (params, number, body) =>
      erpRequest(params, "orders", {
        body,
        method: "POST",
        path: `/${number}/credit/release`,
      }),
    sendReturn: (params, body) =>
      erpRequest(params, "returns", { body, method: "POST" }),
    ship: (params, number, body) =>
      erpRequest(params, "orders", {
        body,
        method: "POST",
        path: `/${number}/external-shipment`,
      }),
  },
  health: (params) => erpRequest(params, "health"),
  importRecords: (params, body) =>
    erpRequest(params, "admin", {
      body,
      method: "POST",
      path: "/import",
      timeoutMs: 60_000,
    }),
  inForce: (params, partnerId, timeoutMs) =>
    erpRequest(params, "contracts", {
      path: partnerId
        ? `/in-force?partnerId=${encodeURIComponent(partnerId)}`
        : "/in-force",
      timeoutMs,
    }),
  listOrders: (params) => erpRequest(params, "orders"),
  order: (params, number, timeoutMs) =>
    erpRequest(params, "orders", { path: `/${number}`, timeoutMs }),
  ordersByReference: (params, reference, timeoutMs) =>
    erpRequest(params, "orders", {
      path: `?reference=${encodeURIComponent(reference)}`,
      timeoutMs,
    }),
  partner: (params, id, timeoutMs) =>
    erpRequest(params, "partners", {
      path: `/${encodeURIComponent(id)}`,
      timeoutMs,
    }),
  patchProduct: (params, sku, body, timeoutMs) =>
    erpRequest(params, "products", {
      body,
      method: "PATCH",
      path: `/${encodeURIComponent(sku)}`,
      timeoutMs,
    }),
  product: (params, sku, timeoutMs) =>
    erpRequest(params, "products", {
      path: `/${encodeURIComponent(sku)}`,
      timeoutMs,
    }),
  removeOrders: (params, references) =>
    erpRequest(params, "admin", {
      body: { references },
      method: "POST",
      path: "/remove-orders",
      timeoutMs: 60_000,
    }),
  settings: (params) => erpRequest(params, "settings"),
};
