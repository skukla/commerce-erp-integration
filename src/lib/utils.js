const hidden = ["secret", "token"];

function stringParameters(params) {
  let headers = params.__ow_headers || {};
  if (headers.authorization) {
    headers = {
      ...headers,
      authorization: "<hidden>",
    };
  }

  let sanitizedParams = {
    ...params,
  };
  for (const key of Object.keys(sanitizedParams)) {
    if (!hidden.every((v) => key.toLowerCase().indexOf(v) === -1)) {
      sanitizedParams = {
        ...sanitizedParams,
        [key]: "<hidden>",
      };
    }
  }

  return JSON.stringify({
    ...sanitizedParams,
    __ow_headers: headers,
  });
}

function getMissingKeys(obj, required) {
  return required.filter((r) => {
    const splits = r.split(".");
    const last = splits.at(-1);
    const traverse = splits
      .slice(0, -1)
      .reduce((tObj, split) => tObj[split] || {}, obj);
    return traverse[last] === undefined || traverse[last] === "";
  });
}

function checkMissingRequestInputs(
  params,
  requiredParams = [],
  requiredHeaders = [],
) {
  let errorMessage = null;

  const normalizedRequiredHeaders = requiredHeaders.map((h) => h.toLowerCase());
  const missingHeaders = getMissingKeys(
    params.__ow_headers || {},
    normalizedRequiredHeaders,
  );
  if (missingHeaders.length > 0) {
    errorMessage = `missing header(s) '${missingHeaders}'`;
  }

  const missingParams = getMissingKeys(params, requiredParams);
  if (missingParams.length > 0) {
    if (errorMessage) {
      errorMessage += " and ";
    } else {
      errorMessage = "";
    }
    errorMessage += `missing parameter(s) '${missingParams}'`;
  }
  return errorMessage;
}

export { checkMissingRequestInputs, getMissingKeys, stringParameters };
