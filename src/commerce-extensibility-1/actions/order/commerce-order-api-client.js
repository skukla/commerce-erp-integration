import { getCommerceClient } from "@adobe/aio-commerce-lib-app";
import { resolveImsAuthParams } from "@adobe/aio-commerce-sdk/auth";

import { COMMERCE_FETCH_OPTIONS } from "#lib/commerce";

async function addComment(params, orderId, data) {
  const imsAuthParams = resolveImsAuthParams(params);
  const client = await getCommerceClient(imsAuthParams, COMMERCE_FETCH_OPTIONS);
  return await client.post(`orders/${orderId}/comments`, {
    json: data,
  });
}

async function getOrder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.get(`orders/${orderId}`).json();
}

async function getInvoice(params, invoiceId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.get(`invoices/${invoiceId}`).json();
}

async function listOrderInvoices(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  const page = await client
    .get("invoices", {
      searchParams: {
        "searchCriteria[filter_groups][0][filters][0][condition_type]": "eq",
        "searchCriteria[filter_groups][0][filters][0][field]": "order_id",
        "searchCriteria[filter_groups][0][filters][0][value]": String(orderId),
      },
    })
    .json();
  return page?.items ?? [];
}

async function invoiceOrder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`order/${orderId}/invoice`, {
    json: { capture: true, notify: false },
  });
}

async function invoiceOrderItems(params, orderId, items) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`order/${orderId}/invoice`, {
    json: { capture: true, items, notify: false },
  });
}

async function invoiceRemainder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client
    .post(`order/${orderId}/invoice`, {
      json: { capture: false, notify: false },
    })
    .json();
}

async function cancelOrder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`orders/${orderId}/cancel`);
}

async function holdOrder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`orders/${orderId}/hold`);
}

async function unholdOrder(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`orders/${orderId}/unhold`);
}

async function refundOrderItems(params, orderId, items, comment, shipping = 0) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client
    .post(`order/${orderId}/refund`, {
      json: {
        appendComment: true,
        arguments: {
          adjustment_negative: 0,
          adjustment_positive: 0,
          extension_attributes: { return_to_stock_items: [] },
          shipping_amount: shipping,
        },
        comment: { comment, is_visible_on_front: 0 },
        items,
        notify: false,
      },
    })
    .json();
}

async function refundOrder(params, orderId, body) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`order/${orderId}/refund`, { json: body }).json();
}

const NOT_FOUND = 404;

async function listOrderReturns(params, orderId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  try {
    const page = await client
      .get("returns", {
        searchParams: {
          "searchCriteria[filter_groups][0][filters][0][condition_type]": "eq",
          "searchCriteria[filter_groups][0][filters][0][field]": "order_id",
          "searchCriteria[filter_groups][0][filters][0][value]":
            String(orderId),
        },
      })
      .json();
    return page?.items ?? [];
  } catch (error) {
    if (error.response?.status === NOT_FOUND) {
      return [];
    }
    throw error;
  }
}

async function getReturn(params, returnId) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.get(`returns/${returnId}`).json();
}

async function updateReturn(params, returnId, rma) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.put(`returns/${returnId}`, {
    json: { rmaDataObject: rma },
  });
}

async function returnReasonLabels(params) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  const attributes = await client.get("returnsAttributeMetadata").json();
  const reason = (attributes ?? []).find((a) => a.attribute_code === "reason");
  return new Map(
    (reason?.options ?? [])
      .filter((o) => o.value !== "" && o.label?.trim())
      .map((o) => [String(o.value), o.label.trim()]),
  );
}

async function addReturnComment(params, returnId, comment) {
  const client = await getCommerceClient(
    resolveImsAuthParams(params),
    COMMERCE_FETCH_OPTIONS,
  );
  return await client.post(`returns/${returnId}/comments`, {
    json: {
      data: {
        admin: true,
        comment,
        customer_notified: false,
        rma_entity_id: Number(returnId),
        visible_on_front: false,
      },
    },
  });
}

export {
  addComment,
  addReturnComment,
  cancelOrder,
  getInvoice,
  getOrder,
  getReturn,
  holdOrder,
  invoiceOrder,
  invoiceOrderItems,
  invoiceRemainder,
  listOrderInvoices,
  listOrderReturns,
  refundOrder,
  refundOrderItems,
  returnReasonLabels,
  unholdOrder,
  updateReturn,
};
