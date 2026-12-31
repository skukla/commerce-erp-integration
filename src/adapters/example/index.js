export function sendPart(_params, part) {
  throw new Error(
    `The example adapter sends nothing: implement sendPart for ${part?.erp?.id ?? "your ERP"}.`,
  );
}

export function readOutcome(_event) {
  return null;
}
