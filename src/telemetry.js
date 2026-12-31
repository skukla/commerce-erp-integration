import {
  defineTelemetryConfig,
  getAioRuntimeResource,
  getPresetInstrumentations,
} from "@adobe/aio-lib-telemetry";

const telemetryConfig = defineTelemetryConfig((_params, isDev) => ({
  diagnostics: {
    logLevel: isDev ? "debug" : "info",
  },
  sdkConfig: {
    instrumentations: getPresetInstrumentations("simple"),
    resource: getAioRuntimeResource(),
    serviceName: "commerce-integration-starter-kit",
  },
}));

function isOperationSuccessful(result) {
  if (
    result &&
    typeof result === "object" &&
    "success" in result &&
    typeof result.success === "boolean" &&
    result.success
  ) {
    return true;
  }
  return false;
}

export { isOperationSuccessful, telemetryConfig };
