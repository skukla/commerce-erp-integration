function transformData(params, erpName) {
  const erp = params.data.erpNumber
    ? ` (ERP sales order ${params.data.erpNumber})`
    : "";
  return {
    statusHistory: {
      comment: `Order ${params.data.status} in ${erpName || "the ERP"}${erp}`,
      is_customer_notified: params.data?.notifyCustomer ? 1 : 0,
      is_visible_on_front: 0,
    },
  };
}

export { transformData };
