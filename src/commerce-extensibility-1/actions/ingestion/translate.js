import { findOrderByIncrementId } from "#lib/commerce";

const SPEC_VERSION = "1.0";
const ERP_SOURCE = /^\/erp(?:\/([a-z][a-z0-9-]{0,62}))?$/u;
const REQUIRED = ["specversion", "id", "source", "type"];

const BAD_REQUEST = 400;
const UNAVAILABLE = 503;

const EVENTS = Object.freeze({
  cancel: "be-observer.sales_order_cancel",
  companyContract: "be-observer.company_contract_update",
  companyCredit: "be-observer.company_credit_update",
  companyStatus: "be-observer.company_status_update",
  creditMemo: "be-observer.sales_order_creditmemo_create",
  hold: "be-observer.sales_order_hold",
  invoice: "be-observer.sales_order_invoice_create",
  payment: "be-observer.sales_order_payment_create",
  product: "be-observer.catalog_product_update",
  returnReceived: "be-observer.rma_status_update",
  shipment: "be-observer.sales_order_shipment_create",
  status: "be-observer.sales_order_status_update",
  stock: "be-observer.catalog_stock_update",
});

export const STARTER_KIT_EVENTS = Object.freeze(Object.values(EVENTS));

export function validateCloudEvent(body) {
  const missing = REQUIRED.filter(
    (key) => typeof body?.[key] !== "string" || !body[key],
  );
  if (missing.length > 0) {
    return {
      message: `not a CloudEvent 1.0: missing ${missing.join(", ")}`,
      success: false,
    };
  }
  if (body.specversion !== SPEC_VERSION) {
    return {
      message: `CloudEvents ${body.specversion} is not ${SPEC_VERSION}`,
      success: false,
    };
  }
  if (!ERP_SOURCE.test(body.source)) {
    return {
      message: `source ${body.source} is not an ERP (/erp or /erp/<id>)`,
      success: false,
    };
  }
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
    return { message: "the event carries no data record", success: false };
  }
  return { success: true };
}

const ITEM_ID = /^[0-9]+$/u;
const listOf = (items) => (Array.isArray(items) ? items : []);
const namesLine = (i) => ITEM_ID.test(String(i?.CustomerLineReference ?? ""));
const namesOrder = (d) =>
  typeof d.PurchaseOrderByCustomer === "string" &&
  d.PurchaseOrderByCustomer.trim() !== "";

function orderItems(items) {
  return listOf(items)
    .filter(namesLine)
    .map((i) => ({
      orderItemId: Number(i.CustomerLineReference),
      qty: i.Quantity,
      sku: i.Material,
    }));
}

function returnId(reference) {
  return reference === null || reference === undefined || reference === ""
    ? null
    : Number(reference);
}

const head = (data, entityId) => ({
  erpNumber: data.SalesOrder,
  id: entityId,
  incrementId: data.PurchaseOrderByCustomer,
  orderId: entityId,
});

const BLOCKS = (level) => level !== "open";

const ORDER_TYPES = {
  "BillingDocument.Created": (d, id) =>
    d.BillingDocumentType === "CreditMemo"
      ? [
          {
            event: EVENTS.creditMemo,
            payload: {
              ...head(d, id),
              commerceReturnId: returnId(d.CustomerReturnReference),
              creditMemoNumber: d.BillingDocument,
              items: orderItems(d.Items),
              notifyCustomer: false,
              returnNumber: d.CustomerReturn ?? null,
              shipping: Number(d.ShippingAmount) || 0,
              total: d.TotalGrossAmount,
            },
          },
        ]
      : [
          {
            event: EVENTS.invoice,
            payload: {
              ...head(d, id),
              invoiceNumber: d.BillingDocument,
              items: orderItems(d.Items),
              notifyCustomer: false,
              status: "invoiced",
            },
          },
        ],
  "CustomerReturn.Changed": (d, id) =>
    d.Status === "received"
      ? [
          {
            event: EVENTS.returnReceived,
            payload: {
              ...head(d, id),
              commerceReturnId: returnId(d.CustomerReturnReference),
              items: orderItems(d.Items),
              returnNumber: d.CustomerReturn,
              status: d.Status,
            },
          },
        ]
      : [],
  "IncomingPayment.Posted": (d, id) => [
    {
      event: EVENTS.payment,
      payload: {
        ...head(d, id),
        amount: d.Amount,
        currency: d.Currency,
        invoiceNumber: d.BillingDocument,
        partnerId: d.Customer,
        paymentNumber: d.Payment,
        reference: d.PaymentReference ?? null,
      },
    },
  ],
  "OutboundDelivery.GoodsIssueStatusChanged": (d, id) => [
    {
      event: EVENTS.shipment,
      payload: {
        ...head(d, id),
        items: orderItems(d.Items),
        notifyCustomer: false,
        status: "shipped",
        stockSourceCode: d.Plant ?? null,
      },
    },
  ],
  "SalesOrder.Changed": (d, id) => salesOrderEvents(d, id),
};

function salesOrderEvents(d, id) {
  const order = {
    ...head(d, id),
    items: orderItems(d.Items),
    notifyCustomer: false,
  };
  const events = [];
  const moved = (status) =>
    d.OverallStatus === status && d.PrevOverallStatus !== status;
  if (moved("canceled")) {
    return [
      {
        event: EVENTS.cancel,
        payload: { ...order, reason: d.Reason ?? null, status: "canceled" },
      },
    ];
  }
  if (Boolean(d.CreditBlock) !== Boolean(d.PrevCreditBlock)) {
    events.push({
      event: EVENTS.hold,
      payload: {
        ...order,
        held: Boolean(d.CreditBlock),
        reason: d.CreditBlock ? (d.Reason ?? null) : null,
        status: d.OverallStatus,
      },
    });
  }
  if (moved("confirmed")) {
    events.push({
      event: EVENTS.status,
      payload: { ...order, status: d.OverallStatus },
    });
  }
  return events;
}

const changed = (d, field) =>
  Array.isArray(d.ChangedFields) && d.ChangedFields.includes(field);

const PRODUCT_FIELDS = [
  ["ProductName", "name"],
  ["ListPrice", "price"],
];

const MASTER_TYPES = {
  "Customer.Changed": (d) => {
    const events = [];
    if (changed(d, "CreditLimit")) {
      events.push({
        event: EVENTS.companyCredit,
        payload: { creditLimit: d.CreditLimit, partnerId: d.Customer },
      });
    }
    if (
      changed(d, "BlockingLevel") &&
      BLOCKS(d.BlockingLevel) !== BLOCKS(d.PrevBlockingLevel)
    ) {
      events.push({
        event: EVENTS.companyStatus,
        payload: { blocked: BLOCKS(d.BlockingLevel), partnerId: d.Customer },
      });
    }
    return events;
  },
  "PriceList.Changed": (d) => [
    {
      event: EVENTS.companyContract,
      payload: { lines: d.Lines, partnerId: d.Customer },
    },
  ],
  "Product.Changed": (d) => {
    const fields = PRODUCT_FIELDS.filter(([erp]) => changed(d, erp));
    if (fields.length === 0) {
      return [];
    }
    const payload = {
      changed: fields.map(([, commerce]) => commerce),
      previous: {},
      sku: d.Product,
    };
    for (const [erp, commerce] of fields) {
      payload[commerce] = d[erp];
      payload.previous[commerce] = d[`Prev${erp}`];
    }
    return [{ event: EVENTS.product, payload }];
  },
  "ProductStock.Changed": (d) => [
    {
      event: EVENTS.stock,
      payload: [
        {
          outOfStock: d.Quantity <= 0,
          quantity: d.Quantity,
          sku: d.Product,
          source: d.Plant,
        },
      ],
    },
  ],
};

const DOCUMENTS = {
  "BillingDocument.Created": (d) =>
    d.BillingDocumentType === "CreditMemo"
      ? { done: "credited", name: "Credit memo", number: d.BillingDocument }
      : { done: "invoiced", name: "Invoice", number: d.BillingDocument },
  "CustomerReturn.Changed": (d) =>
    d.Status === "received"
      ? { done: "received", name: "Return", number: d.CustomerReturn }
      : null,
  "OutboundDelivery.GoodsIssueStatusChanged": (d) => ({
    done: "shipped",
    name: "Shipment",
    number: d.OutboundDelivery,
  }),
};

function unmappedLine(type, data) {
  const document = DOCUMENTS[type]?.(data);
  const line = document ? listOf(data.Items).find((i) => !namesLine(i)) : null;
  return line
    ? `${document.name} ${document.number} line ${line.SalesOrderItem} names no web shop line; nothing was ${document.done} in the web shop.`
    : null;
}

const CHANGES = {
  "BillingDocument.Created": (d) =>
    d.BillingDocumentType === "Invoice" ? { kind: "invoice" } : null,
  "OutboundDelivery.GoodsIssueStatusChanged": (d) => ({
    kind: "shipment",
    lines: listOf(d.Items).map((i) => ({
      customerLineReference: i.CustomerLineReference,
      qty: i.Quantity,
    })),
  }),
  "SalesOrder.Changed": (d) => {
    if (d.OverallStatus === "canceled" && d.PrevOverallStatus !== "canceled") {
      return { kind: "cancel" };
    }
    if (Boolean(d.CreditBlock) === Boolean(d.PrevCreditBlock)) {
      return null;
    }
    return { kind: d.CreditBlock ? "hold" : "release" };
  },
};

export function erpChangeOf(type, data) {
  const change = Object.hasOwn(CHANGES, type) ? CHANGES[type](data) : null;
  return change ? { ...change, salesOrder: data.SalesOrder } : null;
}

export const TRANSLATIONS = Object.freeze({ ...ORDER_TYPES, ...MASTER_TYPES });

const named = (payload, erpId) =>
  erpId && !Array.isArray(payload) ? { ...payload, erpId } : payload;

export async function translateErpEvent(params, cloudEvent, deps = {}) {
  const { data, source, type } = cloudEvent;
  const erpId = ERP_SOURCE.exec(source)?.[1];
  if (!Object.hasOwn(TRANSLATIONS, type)) {
    return {
      message: `unknown ERP event type ${type}`,
      ok: false,
      statusCode: BAD_REQUEST,
    };
  }
  if (Object.hasOwn(ORDER_TYPES, type) && !namesOrder(data)) {
    return {
      erpId,
      events: [],
      ok: true,
      skipped: `sales order ${data.SalesOrder} was made in the ERP; the web shop has no order for it`,
    };
  }
  const unmapped = unmappedLine(type, data);
  if (unmapped) {
    return { message: unmapped, ok: false, statusCode: BAD_REQUEST };
  }
  let entityId;
  if (Object.hasOwn(ORDER_TYPES, type)) {
    const found = await (deps.findOrder ?? findOrderByIncrementId)(
      params,
      data.PurchaseOrderByCustomer,
    );
    if (!found) {
      return {
        message: `Commerce has no order ${data.PurchaseOrderByCustomer} yet`,
        ok: false,
        statusCode: UNAVAILABLE,
      };
    }
    ({ entityId } = found);
  }
  const events = TRANSLATIONS[type](data, entityId).map((e) => ({
    event: e.event,
    payload: named(e.payload, erpId),
  }));
  return { erpId, events, ok: true };
}
