import { getSystemConfigByKey } from "@adobe/aio-commerce-lib-config";

import { commerceClient } from "#lib/commerce";

export const FIRST_COPY_APP_ID = "commerce-erp-integration";

const COMMERCE_PROVIDER_KEY = "commerce";

async function writeProviderId(params, providerId) {
  const client = await commerceClient(params);
  await client
    .put("eventing/updateConfiguration", {
      json: { config: { provider_id: providerId } },
    })
    .json();
}

export async function install(config, context) {
  const { logger, params } = context;
  if (config?.metadata?.id !== FIRST_COPY_APP_ID) {
    logger.info(
      `Event provider id left as it is: ${config?.metadata?.id} is not the first copy on this store.`,
    );
    return { skipped: "not the first copy" };
  }
  const stored = await getSystemConfigByKey("events");
  const providerId = stored?.providers?.[COMMERCE_PROVIDER_KEY]?.id;
  if (!providerId) {
    throw new Error(
      "No Commerce event provider was recorded by the Eventing step, so there is no id to set.",
    );
  }
  await writeProviderId(params, providerId);
  logger.info(`Commerce eventing now names event provider ${providerId}.`);
  return { providerId };
}

export async function uninstall(config, context) {
  const { logger, params } = context;
  if (config?.metadata?.id !== FIRST_COPY_APP_ID) {
    return;
  }
  await writeProviderId(params, "");
  logger.info("Commerce eventing's event provider id cleared.");
}
