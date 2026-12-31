function transformData(params) {
  const { data } = params;
  const product = { sku: data.sku };
  for (const field of data.changed) {
    product[field] = data[field];
  }
  return { product };
}

export { transformData };
