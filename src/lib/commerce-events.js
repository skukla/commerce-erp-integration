export const COMMERCE_EVENTS = {
  companySaved: "observer.company_save_commit_after",
  invoiceSaved: "observer.sales_order_invoice_save_after",
  orderSaved: "observer.sales_order_save_commit_after",
  productDeleted: "observer.catalog_product_delete_commit_after",
  productSaved: "observer.catalog_product_save_commit_after",
  returnSaved: "observer.rma_save_commit_after",
  shipmentSaved: "observer.sales_order_shipment_save_after",
  stockItemSaved: "observer.cataloginventory_stock_item_save_commit_after",
};

export const ORIGIN_SYSTEM = "Adobe Commerce";

const DOCUMENTS = {
  [COMMERCE_EVENTS.companySaved]: "company",
  [COMMERCE_EVENTS.invoiceSaved]: "invoice",
  [COMMERCE_EVENTS.orderSaved]: "order",
  [COMMERCE_EVENTS.productSaved]: "product",
  [COMMERCE_EVENTS.returnSaved]: "return",
  [COMMERCE_EVENTS.shipmentSaved]: "shipment",
  [COMMERCE_EVENTS.stockItemSaved]: "stock item",
};

export function withEventId(origin, params) {
  const id = params?.id;
  return typeof id === "string" && id ? { ...origin, eventId: id } : origin;
}

export function originOf(event, params, number) {
  const noun = DOCUMENTS[event] ?? "change";
  const document =
    number === undefined || number === null || number === ""
      ? noun
      : `${noun} ${number}`;
  return withEventId({ document, system: ORIGIN_SYSTEM }, params);
}
