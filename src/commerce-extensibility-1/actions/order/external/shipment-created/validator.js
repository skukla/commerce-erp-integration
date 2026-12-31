import Ajv from "ajv";

import schema from "./schema.json";

function validateData(params) {
  const { data } = params;
  const ajv = new Ajv();
  const validate = ajv.compile(schema);
  const isValid = validate(data);
  if (!isValid) {
    return {
      message: `Data provided does not validate with the schema: ${JSON.stringify(data)}`,
      success: false,
    };
  }
  if (data.items.length === 0) {
    return {
      message: `The ERP's shipment for order ${data.incrementId ?? data.orderId} names no lines; nothing was shipped in Commerce.`,
      success: false,
    };
  }
  return {
    success: true,
  };
}

export { validateData };
