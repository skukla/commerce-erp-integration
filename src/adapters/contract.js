export const ADAPTER_FUNCTIONS = Object.freeze(["sendPart", "readOutcome"]);

export function assertAdapter(adapter, kind = "adapter") {
  for (const name of ADAPTER_FUNCTIONS) {
    if (typeof adapter?.[name] !== "function") {
      throw new Error(`${kind} does not implement ${name}`);
    }
  }
  return adapter;
}

export function paramsForErp(params, entry) {
  return {
    ...params,
    ERP_BASE_URL: entry.connection?.baseUrl ?? params.ERP_BASE_URL,
    ERP_DISPLAY_NAME: entry.name,
    ...imsParamsOf(entry.connection?.auth),
  };
}

const NOT_A_CONTEXT_CHARACTER = /[^a-zA-Z0-9_.-]/gu;

function imsParamsOf(auth) {
  if (!auth) {
    return {};
  }
  return {
    AIO_COMMERCE_AUTH_IMS_CLIENT_ID: auth.clientId,
    AIO_COMMERCE_AUTH_IMS_CLIENT_SECRETS: [auth.clientSecret],
    AIO_COMMERCE_AUTH_IMS_CONTEXT: `erp-${auth.clientId.replace(NOT_A_CONTEXT_CHARACTER, "-")}`,
    AIO_COMMERCE_AUTH_IMS_ORG_ID: auth.orgId,
    AIO_COMMERCE_AUTH_IMS_SCOPES: auth.scopes,
    ...(auth.technicalAccountId
      ? { AIO_COMMERCE_AUTH_IMS_TECHNICAL_ACCOUNT_ID: auth.technicalAccountId }
      : {}),
    ...(auth.technicalAccountEmail
      ? {
          AIO_COMMERCE_AUTH_IMS_TECHNICAL_ACCOUNT_EMAIL:
            auth.technicalAccountEmail,
        }
      : {}),
  };
}
