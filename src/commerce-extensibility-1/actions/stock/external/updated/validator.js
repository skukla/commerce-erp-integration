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
  return {
    success: true,
  };
}

export { validateData };
