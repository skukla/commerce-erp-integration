import { defineConfig } from "@adobe/aio-commerce-lib-app/config";

const field = (name: string, source?: string) =>
  source ? { name, source } : { name };

const COPY_NUMBER = /^[0-9]+$/;
const APP_ID = /^[a-z0-9-]+$/;

function copyIdentity(): { appId: string; menuId: string } {
  const copy = process.env.DEMO_BUILDER_COPY_NUMBER?.trim();
  const given = process.env.DEMO_BUILDER_APP_ID?.trim();
  if (!(copy || given)) {
    return { appId: "commerce-erp-integration", menuId: "erp_integration" };
  }
  if (given) {
    if (!APP_ID.test(given)) {
      throw new Error(
        `DEMO_BUILDER_APP_ID must be lower-case letters, digits and hyphens, not "${given}".`,
      );
    }
    return { appId: given, menuId: given.replace(/-/g, "_") };
  }
  if (!COPY_NUMBER.test(copy as string)) {
    throw new Error(
      `DEMO_BUILDER_COPY_NUMBER must be a number, not "${copy}".`,
    );
  }
  return {
    appId: `erp-integration-${copy}`,
    menuId: `erp_integration_${copy}`,
  };
}

const { appId, menuId } = copyIdentity();
const integrationName =
  process.env.INTEGRATION_DISPLAY_NAME?.trim() || "ERP Integration";

export default defineConfig({
  adminUi: {
    menu: {
      description:
        "Health of the ERP integration, sync log, reset and controls",
      id: menuId,
      label: "Integration",
      pageTitle: integrationName,
    },
    order: {
      gridColumns: {
        columns: [
          {
            align: "left",
            id: `${menuId}_order`,
            label: "ERP order",
            type: "string",
          },
          {
            align: "left",
            id: `${menuId}_parts`,
            label: "ERP parts",
            type: "string",
          },
        ],
        description:
          "The ERP's order number and whether the order reached the ERP",
        label: "ERP order",
        runtimeAction: "admin-ui/order-grid",
      },
      viewButtons: [
        {
          id: `${menuId}_order_parts`,
          label: "ERP parts",
          path: "#/order-parts",
          type: "view",
        },
      ],
    },
    product: {
      massActions: [
        {
          id: `${menuId}_move_stock`,
          label: "Move stock between ERP warehouses",
          path: "#/move-stock",
          title: "Move stock between ERP warehouses",
          type: "view",
        },
      ],
    },
  },
  businessConfig: {
    schema: [
      {
        default: true,
        description:
          "Orders placed on this website are created in the ERP, and the ERP's order number is written back.",
        label: "Send orders to the ERP",
        name: "orders_send",
        type: "boolean",
      },
      {
        default: true,
        description:
          "An order placed while the ERP is offline is sent when the ERP is back (retried for up to a day). When off, such an order is not sent.",
        label: "Hold orders while the ERP is offline",
        name: "orders_hold_offline",
        type: "boolean",
      },
      {
        default: "",
        description:
          "A status code to set on the Commerce order when the ERP confirms it, created at Stores → Settings → Order Status and assigned to the Pending state (not as its default), for example erp_confirmed. Blank: a note only. No status can move an order to Processing; Commerce does that itself when the order is invoiced or shipped.",
        label: "Order status when the ERP confirms",
        name: "orders_confirm_status",
        type: "text",
      },
      {
        default: "1000",
        description:
          "The ERP sales organization that sells through this website (four letters or digits, like an SAP sales org). Orders from this website carry it.",
        label: "ERP sales organization for this website",
        name: "structure_sales_org",
        type: "text",
      },
      {
        default: "",
        description:
          "What the ERP calls that sales organization. Blank: the ERP prints the website's name.",
        label: "Sales organization name",
        name: "structure_sales_org_name",
        type: "text",
      },
      {
        default: "",
        description:
          "Put in front of the ERP order number written onto Commerce orders, as ACME-0000001042, so two ERPs on one store tell their orders apart. Blank: the first four letters of the ERP's name. Set at Default Config.",
        label: "Prefix on ERP order numbers in Commerce",
        name: "structure_order_prefix",
        type: "text",
      },
      {
        default: "all",
        description:
          "Which products belong to this ERP. All: every product no other ERP claims by attribute (the catch-all; with one ERP, everything). Attribute: the products whose attribute names this ERP. Websites: the products sold on the websites named below; an order from one of them goes whole to this ERP unless another ERP owns a line by attribute or as the catch-all. Set at Default Config.",
        label: "Which products belong to this ERP",
        name: "structure_owns",
        options: [
          { label: "All products", value: "all" },
          {
            label: "Products whose attribute names this ERP",
            value: "attribute",
          },
          {
            label: "Products sold on the websites named below",
            value: "websites",
          },
        ],
        selectionMode: "single",
        type: "list",
      },
      {
        default: "",
        description:
          "A product attribute and value that names this ERP, as erp_owner=ACME (used with Attribute above).",
        label: "Product attribute that names this ERP",
        name: "structure_owns_attribute",
        type: "text",
      },
      {
        default: "",
        description:
          "Comma-separated Commerce website codes, as base, eu: orders from these websites go to this ERP (used with Websites above).",
        label: "Websites whose products this ERP owns",
        name: "structure_owns_websites",
        type: "text",
      },
      {
        default: "UTC",
        description:
          "The timezone the schedules below are read in, as an IANA name like America/Chicago or Europe/Berlin. Set at Default Config.",
        label: "Store timezone for schedules",
        name: "schedule_timezone",
        type: "text",
      },
      {
        default: true,
        description:
          "Publish each ERP's prices in force into the companies' shared catalogs on the schedule below, so a price whose start or end date arrives takes effect. Set at Default Config.",
        label: "Publish ERP prices into the shared catalogs",
        name: "schedule_prices_enabled",
        type: "boolean",
      },
      {
        default: "hourly",
        description: "How often the price publish runs.",
        label: "Price publish: how often",
        name: "schedule_prices_frequency",
        options: [
          { label: "Every hour", value: "hourly" },
          { label: "Every day", value: "daily" },
          { label: "Every week", value: "weekly" },
        ],
        selectionMode: "single",
        type: "list",
      },
      {
        default: "5",
        description:
          "The minute past each hour, store time, the hourly price publish runs at.",
        label: "Price publish: minute past the hour",
        name: "schedule_prices_minute",
        options: Array.from({ length: 12 }, (_, i) => ({
          label: `:${String(i * 5).padStart(2, "0")}`,
          value: String(i * 5),
        })),
        selectionMode: "single",
        type: "list",
      },
      {
        default: "02:00",
        description:
          "The time of day, store time, as HH:MM in 24 hours, the daily or weekly price publish runs at. It runs within five minutes of it.",
        label: "Price publish: time of day",
        name: "schedule_prices_time",
        type: "text",
      },
      {
        default: "monday",
        description: "The day the weekly price publish runs on.",
        label: "Price publish: day of the week",
        name: "schedule_prices_weekday",
        options: [
          { label: "Monday", value: "monday" },
          { label: "Tuesday", value: "tuesday" },
          { label: "Wednesday", value: "wednesday" },
          { label: "Thursday", value: "thursday" },
          { label: "Friday", value: "friday" },
          { label: "Saturday", value: "saturday" },
          { label: "Sunday", value: "sunday" },
        ],
        selectionMode: "single",
        type: "list",
      },
    ],
  },
  eventing: {
    commerce: [
      {
        events: [
          {
            description:
              "Fires after a product is created or updated in Commerce, used to keep the ERP materials in step between resets",
            fields: [
              field("id"),
              field("sku"),
              field("name"),
              field("price"),
              field("type_id"),
              field("created_at"),
              field("updated_at"),
            ],
            label: "Product Created or Updated",
            name: "observer.catalog_product_save_commit_after",
            priority: true,
            runtimeActions: [
              "product-commerce/created",
              "product-commerce/updated",
            ],
          },
          {
            description:
              "Fires after a product is deleted in Commerce, so the ERP copy goes too instead of lingering until the next reset",
            fields: [field("id"), field("sku"), field("erp_owner")],
            label: "Product Deleted",
            name: "observer.catalog_product_delete_commit_after",
            priority: true,
            runtimeActions: ["product-commerce/deleted"],
          },
          {
            description:
              "Fires after a B2B company is created or changed in Commerce, so the business partner in the ERP follows at once (it replaces the minute refresh that polled every company)",
            fields: [field("entity_id")],
            label: "Company Saved",
            name: "observer.company_save_commit_after",
            priority: true,
            runtimeActions: ["company-commerce/saved"],
          },
          {
            description:
              "Fires after an order is saved in Commerce, used to create each new order in the ERP and write back the ERP order number",
            fields: [
              field("increment_id"),
              field("store_id"),
              field("ext_order_id"),
              field("customer_email"),
              field("customer_group_id"),
              field("customer_id"),
              field("base_grand_total"),
              field("base_currency_code"),
              field("created_at"),
              field("updated_at"),
              field("_isNew"),
              field("state"),
              field("status"),
              field("items[].item_id"),
              field("items[].sku"),
              field("items[].qty_ordered"),
              field("items[].base_price"),
              field("items[].base_discount_amount"),
              field("items[].base_tax_amount"),
              field("items[].base_discount_tax_compensation_amount"),
              field("items[].parent_item_id"),
              field("base_shipping_amount"),
              field("base_shipping_discount_amount"),
              field("base_shipping_tax_amount"),
              field("base_shipping_discount_tax_compensation_amnt"),
            ],
            label: "Order Saved",
            name: "observer.sales_order_save_commit_after",
            priority: true,
            runtimeActions: [
              "order-commerce/created",
              "order-commerce/changed",
            ],
          },
          {
            description:
              "Fires after a shipment is saved in Commerce, so a shipment made in Commerce Admin is recorded on the ERP order",
            fields: [
              field("entity_id"),
              field("order_id"),
              field("increment_id"),
              field("items[].order_item_id"),
              field("items[].qty"),
              field("items[].sku"),
              field("extension_attributes.source_code"),
            ],
            label: "Shipment Saved",
            name: "observer.sales_order_shipment_save_after",
            priority: true,
            runtimeActions: ["order-commerce/shipped"],
          },
          {
            description:
              "Fires after an invoice is saved in Commerce, so an invoice made in Commerce Admin invoices the ERP order",
            fields: [
              field("entity_id"),
              field("order_id"),
              field("increment_id"),
              field("state"),
            ],
            label: "Invoice Saved",
            name: "observer.sales_order_invoice_save_after",
            priority: true,
            runtimeActions: ["order-commerce/invoiced"],
          },
          {
            description:
              "Fires after a return is saved in Commerce, so each ERP that sold its lines is sent its return order (the return itself is read from Commerce)",
            fields: [
              field("entity_id"),
              field("increment_id"),
              field("order_id"),
              field("status"),
            ],
            label: "Return Saved",
            name: "observer.rma_save_commit_after",
            priority: true,
            runtimeActions: ["order-commerce/return-saved"],
          },
          {
            description:
              "Fires after a stock item is saved in Commerce, used to keep the ERP stock in step with the store",
            fields: [
              field("item_id"),
              field("product_id"),
              field("qty"),
              field("is_in_stock"),
            ],
            label: "Stock Item Updated",
            name: "observer.cataloginventory_stock_item_save_commit_after",
            priority: true,
            runtimeActions: ["stock-commerce/updated"],
          },
        ],
        provider: {
          description: "Commerce events the ERP integration listens to",
          key: "commerce",
          label: "Commerce Provider",
        },
      },
    ],
    external: [
      {
        events: [
          {
            description: "The ERP changed a product price or name",
            label: "ERP Product Updated",
            name: "be-observer.catalog_product_update",
            runtimeActions: ["product-backoffice/updated"],
          },
          {
            description: "The ERP changed stock levels",
            label: "ERP Stock Updated",
            name: "be-observer.catalog_stock_update",
            runtimeActions: ["stock-backoffice/updated"],
          },
          {
            description: "The ERP confirmed a sales order",
            label: "ERP Order Status Updated",
            name: "be-observer.sales_order_status_update",
            runtimeActions: ["order-backoffice/updated"],
          },
          {
            description: "The ERP shipped a sales order",
            label: "ERP Order Shipment Created",
            name: "be-observer.sales_order_shipment_create",
            runtimeActions: ["order-backoffice/shipment-created"],
          },
          {
            description: "The ERP invoiced a sales order",
            label: "ERP Order Invoice Created",
            name: "be-observer.sales_order_invoice_create",
            runtimeActions: ["order-backoffice/invoice-created"],
          },
          {
            description: "The ERP cancelled a sales order",
            label: "ERP Order Cancelled",
            name: "be-observer.sales_order_cancel",
            runtimeActions: ["order-backoffice/cancelled"],
          },
          {
            description:
              "The ERP put a sales order on credit hold, or released it",
            label: "ERP Order Credit Hold",
            name: "be-observer.sales_order_hold",
            runtimeActions: ["order-backoffice/hold"],
          },
          {
            description:
              "The ERP posted a credit memo for some lines of a sales order, for a return or without one",
            label: "ERP Order Credit Memo Created",
            name: "be-observer.sales_order_creditmemo_create",
            runtimeActions: ["order-backoffice/creditmemo-created"],
          },
          {
            description:
              "The ERP posted a payment against an invoice of a sales order",
            label: "ERP Order Payment Received",
            name: "be-observer.sales_order_payment_create",
            runtimeActions: ["order-backoffice/payment-received"],
          },
          {
            description:
              "The goods of a return order are back in the ERP warehouse",
            label: "ERP Return Received",
            name: "be-observer.rma_status_update",
            runtimeActions: ["order-backoffice/return-updated"],
          },
          {
            description: "The ERP changed an account credit limit",
            label: "ERP Company Credit Updated",
            name: "be-observer.company_credit_update",
            runtimeActions: ["company-backoffice/credit-updated"],
          },
          {
            description: "The ERP blocked or unblocked an account",
            label: "ERP Company Status Updated",
            name: "be-observer.company_status_update",
            runtimeActions: ["company-backoffice/status-updated"],
          },
          {
            description:
              "The ERP changed the prices in force for a customer (its price lists), sent as the whole set for that customer",
            label: "ERP Customer Prices Updated",
            name: "be-observer.company_contract_update",
            runtimeActions: ["company-backoffice/contract-updated"],
          },
        ],
        provider: {
          description:
            "The ERP, the back-office system that publishes these events",
          key: "erp",
          label: "ERP Provider",
        },
      },
    ],
  },
  installation: {
    customInstallationSteps: [
      {
        description:
          "Names this app's Commerce event provider in Commerce's eventing configuration, which the installer leaves blank.",
        name: "Set the event provider id",
        script: "./src/installation/set-event-provider.js",
      },
    ],
  },
  metadata: {
    description:
      "Adobe Commerce integration to a demo ERP: orders to the ERP with the ERP number written back, the ERP's contract prices in each company's shared catalog, and the ERP events (prices, stock, credit limits, order statuses) applied to Commerce.",
    displayName: integrationName,
    id: appId,
    upgradeMode: "auto",
    version: "0.15.0",
  },
  webhooks: [
    {
      category: "validation",
      description:
        "As the order is placed, asks each owning ERP whether the company can carry its part (credit) and by when it can promise the quantity (availability); a definitive credit refusal stops the order, a slow or down ERP never does",
      label: "ERP credit and availability at placement",
      requireAdobeAuth: true,
      runtimeAction: "webhook/placement",
      webhook: {
        batch_name: "erp_placement_checks",
        fallback_error_message:
          "The ERP could not confirm this order right now. Please try again in a moment.",
        headers: [{ name: "X-OW-EXTRA-LOGGING", value: "on" }],
        hook_name: "erp_placement_checks",
        method: "POST",
        required: false,
        soft_timeout: 1000,
        timeout: 10_000,
        webhook_method: "plugin.sales.api.order_management.place",
        webhook_type: "before",
      },
    },
  ],
});
