function validateData(data) {
  const product = data?.value ?? data;
  if (!product?.sku) {
    return { message: "the product event carries no sku", success: false };
  }
  return { success: true };
}

export { validateData };
