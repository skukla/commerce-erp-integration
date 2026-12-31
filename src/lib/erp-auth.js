const REQUIRED = ["clientId", "clientSecret", "orgId"];
const OPTIONAL = ["technicalAccountId", "technicalAccountEmail"];

function isFilled(value) {
  return typeof value === "string" && value.trim() !== "";
}

export function erpAuthProblem(auth) {
  if (auth === undefined || auth === null) {
    return null;
  }
  if (typeof auth !== "object" || Array.isArray(auth)) {
    return "connection.auth is { clientId, clientSecret, orgId, scopes }";
  }
  const missing = REQUIRED.find((key) => !isFilled(auth[key]));
  if (missing) {
    return `connection.auth.${missing} must be a non-empty string`;
  }
  const { scopes } = auth;
  if (!(Array.isArray(scopes) && scopes.length > 0 && scopes.every(isFilled))) {
    return "connection.auth.scopes must be a list of scope names";
  }
  const wrong = OPTIONAL.find(
    (key) => auth[key] !== undefined && !isFilled(auth[key]),
  );
  return wrong ? `connection.auth.${wrong} must be a non-empty string` : null;
}

export function authToKeep(entry, stored) {
  const sent = entry.connection?.auth;
  if (sent === null) {
    return;
  }
  if (sent !== undefined) {
    return sent;
  }
  return stored.find((e) => e.id === entry.id)?.connection?.auth ?? undefined;
}

export function redactErp(entry) {
  const auth = entry?.connection?.auth;
  if (!auth) {
    return entry;
  }
  return {
    ...entry,
    connection: {
      ...entry.connection,
      auth: {
        clientId: auth.clientId,
        hasSecret: isFilled(auth.clientSecret),
        orgId: auth.orgId,
      },
    },
  };
}
