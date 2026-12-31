function transformData(params) {
  const sourceItems = [];
  for (const stockUpdate of params.data) {
    sourceItems.push(transform(stockUpdate));
  }
  return {
    sourceItems,
  };
}

function transform(stockUpdate) {
  return {
    quantity: stockUpdate.quantity,
    sku: stockUpdate.sku,
    source_code: stockUpdate.source,
    status: stockUpdate.outOfStock ? 0 : 1,
  };
}

export { transformData };
