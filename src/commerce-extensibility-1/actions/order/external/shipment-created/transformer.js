function transformData(params) {
  const erp = params.data.erpNumber
    ? ` (ERP sales order ${params.data.erpNumber})`
    : "";
  return {
    arguments: {
      extension_attributes: {
        source_code: params.data.stockSourceCode || "default",
      },
    },
    comment: { comment: `Shipped from the ERP${erp}`, is_visible_on_front: 0 },
    items: params.data.items.map((item) => ({
      order_item_id: item.orderItemId,
      qty: item.qty,
    })),
    notify: false,
    tracks: (params.data.tracks || []).map((t) => ({
      carrier_code: t.carrierCode,
      title: t.title,
      track_number: t.trackNumber,
    })),
  };
}

export { transformData };
