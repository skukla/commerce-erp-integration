export function crashReport(error) {
  return {
    body: "The integration keeps running: orders and updates still cross. Reload the page to try again.",
    details: errorDetails(error),
    title: "This page hit an error",
  };
}

function errorDetails(error) {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }
  return error === undefined ? "No details were given." : String(error);
}
