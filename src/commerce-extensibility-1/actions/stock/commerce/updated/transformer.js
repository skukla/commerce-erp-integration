function transformData(data) {
  const item = data.value ?? data;
  return {
    productId: Number(item.product_id),
    stock: Math.max(0, Math.floor(Number(item.qty))),
  };
}

export { transformData };
