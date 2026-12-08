/*
 * Commerce's eventing endpoints and Adobe I/O Events, in memory, as fetch answers them: just
 * enough for @adobe/aio-commerce-lib-app's own installer and upgrader to run against (its code
 * is the real one). Commerce's rule is the documented one ("REST endpoints for eventing",
 * developer.adobe.com, read 2026-12-03): PUT eventSubscribe MERGES the fields it is sent into
 * the subscription's, and cannot take one away.
 */
export const COMMERCE_URL = "https://commerce.example";
const ORIGIN = /^https:\/\/[^/]+\//u;
const API_VERSION = /^V1\//u;
const QUERY = /\?.*$/u;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });

/** The fields by name, the later ones laid over the earlier. */
const merged = (before, after = []) => [
  ...new Map([...before, ...after].map((f) => [f.name, f])).values(),
];

export function inMemoryAdobe() {
  const subscriptions = new Map();
  const commerceProviders = [{ workspace_configuration: "******" }];
  const ioProviders = [];
  const registrations = [];
  /** Every write to a subscription, in order: `[what, name]`. */
  const writes = [];
  let refuseUpdates = false;

  const commerce = {
    "GET eventing/eventProvider": () => json(commerceProviders),
    "GET eventing/getEventSubscriptions": () =>
      json([...subscriptions.values()]),
    "POST eventing/eventProvider": (_name, { eventProvider }) => {
      commerceProviders.push(eventProvider);
      return json(eventProvider);
    },
    "POST eventing/eventSubscribe": (_name, { event }) => {
      writes.push(["create", event.name]);
      subscriptions.set(event.name, event);
      return json(null);
    },
    "POST eventing/eventUnsubscribe": (name) => {
      writes.push(["delete", name]);
      subscriptions.delete(name);
      return json(null);
    },
    "PUT eventing/eventSubscribe": (name, { event }) => {
      if (refuseUpdates) {
        return json({ message: "Commerce refused" }, 400);
      }
      writes.push(["update", name]);
      const before = subscriptions.get(name);
      subscriptions.set(name, {
        ...before,
        ...event,
        fields: merged(before.fields, event.fields),
        name,
      });
      return json(null);
    },
    "PUT eventing/updateConfiguration": () => json(true),
  };

  function answerCommerce(method, path, body) {
    const [area, what, ...name] = path.replace(API_VERSION, "").split("/");
    const answer = commerce[`${method} ${area}/${what}`];
    return answer
      ? answer(name.join("/"), body)
      : json({ message: `no ${method} ${path}` }, 404);
  }

  function listIoEvents(kind) {
    return kind === "providers"
      ? json({
          _embedded: {
            providers: ioProviders.map(({ events, ...provider }) => ({
              ...provider,
              _embedded: { eventmetadata: events },
            })),
          },
        })
      : json({ _embedded: { registrations } });
  }

  function createInIoEvents(parts, body) {
    const kind = parts.at(-1);
    if (kind === "eventmetadata") {
      ioProviders.find((p) => p.id === parts.at(-2)).events.push(body);
      return json(body);
    }
    if (kind === "registrations") {
      registrations.push({ ...body, id: `reg-${registrations.length}` });
      return json(registrations.at(-1));
    }
    const made = {
      description: body.description,
      id: `provider-${ioProviders.length}`,
      instance_id: body.instance_id,
      label: body.label,
      provider_metadata: body.provider_metadata,
    };
    ioProviders.push({ ...made, events: [] });
    return json(made);
  }

  return {
    async fetch(input, init) {
      const request = new Request(input, init);
      const text = await request.text();
      const body = text ? JSON.parse(text) : undefined;
      const path = request.url.replace(ORIGIN, "").replace(QUERY, "");
      if (request.url.startsWith(COMMERCE_URL)) {
        return answerCommerce(request.method, path, body);
      }
      const parts = path.split("/");
      return request.method === "GET"
        ? listIoEvents(parts.at(-1))
        : createInIoEvents(parts, body);
    },
    /** The names of the fields Commerce sends with one of the app's events. */
    fieldsOf: (name) => subscriptions.get(name)?.fields.map((f) => f.name),
    refuseUpdates(refuse) {
      refuseUpdates = refuse;
    },
    registrations,
    writes,
  };
}
