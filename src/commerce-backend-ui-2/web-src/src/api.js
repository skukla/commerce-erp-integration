/* global fetch, window */

import { settingsPath } from "#web/settings-view.js";

const PACKAGE = "erp";

export function makeApi(ims, origin = window.location.origin) {
  async function call(action, { method = "GET", body } = {}) {
    const res = await fetch(`${origin}/api/v1/web/${PACKAGE}/${action}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${ims.imsToken}`,
        "Content-Type": "application/json",
        "x-gw-ims-org-id": ims.imsOrgId,
      },
      method,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { message: text };
    }
    if (!res.ok) {
      throw new Error(
        data.message || data.error || `${action} answered ${res.status}`,
      );
    }
    return data;
  }
  return {
    erps: () => call("erps"),
    history: (failedOnly, erp) => {
      const query = new URLSearchParams({
        ...(failedOnly ? { failedOnly: "true" } : {}),
        ...(erp ? { erp } : {}),
      }).toString();
      return call(query ? `history?${query}` : "history");
    },
    keyMap: () => call("keymap"),
    lookup: (query) => call(`lookup?${new URLSearchParams(query).toString()}`),
    moveStock: (body) => call("move-stock", { body, method: "POST" }),
    moveStockSources: (productIds) =>
      call(
        `move-stock?${new URLSearchParams({ productIds: productIds.join(",") }).toString()}`,
      ),
    orderParts: (orderId) =>
      call(`order-parts?orderId=${encodeURIComponent(orderId)}`),
    resendPart: (incrementId, erpId) =>
      call("resend-part", { body: { erpId, incrementId }, method: "POST" }),
    retry: (target) => call("history", { body: target, method: "POST" }),
    saveErpSettings: (id, website, values) =>
      call("erps", { body: { id, values, website }, method: "PATCH" }),
    saveSettings: (scope, values) =>
      call("settings", { body: { scope, values }, method: "PATCH" }),
    scheduled: () => call("history?scheduled=true"),
    settings: (scope, options) => call(settingsPath(scope, options)),
    settingsForErp: (websites, erp) =>
      call(
        `settings?${new URLSearchParams({ erp, websites: websites.join(",") }).toString()}`,
      ),
    status: () => call("status"),
    trace: (incrementId) =>
      call(`history?trace=${encodeURIComponent(incrementId)}`),
  };
}
