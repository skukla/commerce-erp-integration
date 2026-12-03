// biome-ignore-all lint/suspicious/useAwait: stand-ins answer promises without waiting on anything
/*
 * A redeploy brings an installed store's event subscriptions to the fields this version declares
 * (Demo Builder AB-90). Adobe's own installer and upgrader run here, unmocked
 * (@adobe/aio-commerce-lib-app), against an in-memory Commerce; only App Builder's storage,
 * Runtime's call to itself and the network are stand-ins.
 *
 * The store starts where real ones are: installed at 0.13.0 from before the order event carried
 * each line's discount and tax, two fields added while the version stayed 0.13.0.
 */
import { installationRuntimeAction } from "@adobe/aio-commerce-lib-app/actions/installation";

import { fakeState } from "../box/state.js";

const box = await vi.hoisted(async () => {
  // Before anything loads Adobe's auth library, which takes this function as it loads.
  const { default: ims } = await import("@adobe/aio-lib-ims");
  ims.getToken = async () => "token";
  return { files: new Map(), invoked: [], state: null };
});
vi.mock("@adobe/aio-lib-state", () => ({
  init: async () => box.state,
  MAX_TTL: 1,
}));
vi.mock("@adobe/aio-lib-files", () => ({
  init: async () => ({
    read: async (path) => {
      if (!box.files.has(path)) {
        throw new Error(`no file ${path}`);
      }
      return Buffer.from(box.files.get(path));
    },
    write: async (path, text) => box.files.set(path, text),
  }),
}));
vi.mock("openwhisk", () => ({
  default: () => ({
    actions: {
      invoke: async ({ params }) => {
        box.invoked.push(params);
        return { activationId: "act-1" };
      },
    },
  }),
}));
// The installer's two small records: the store the app is for, and its providers' ids.
vi.mock("@adobe/aio-commerce-lib-config", async (importOriginal) => ({
  ...(await importOriginal()),
  getSystemConfigByKey: async (key) =>
    key === "system.association"
      ? { commerce: { baseUrl: "https://commerce.example", env: "saas" } }
      : null,
  setSystemConfigByKey: async () => undefined,
}));

import manifest from "../../src/commerce-extensibility-1/.generated/app.commerce.manifest.json" with {
  type: "json",
};
import { COMMERCE_URL, inMemoryAdobe } from "./in-memory-adobe.js";

const ORDER_EVENT = "observer.sales_order_save_commit_after";
const ORDER_SAVED = `commerce_erp_integration.${ORDER_EVENT}`;
const ADDED = ["items[].base_discount_amount", "items[].base_tax_amount"];
const INSTALLED_VERSION = "0.13.0";
const STARTED = 202;
const CONFLICT = 409;
const FAILED = 500;

/** Only the app's events: its Admin page and webhooks have other endpoints and other tests. */
const THIS_VERSION = {
  eventing: manifest.eventing,
  metadata: manifest.metadata,
};

/** The app at `version`, with the order event's fields as `change` leaves them. */
function appWith(version, change) {
  const app = structuredClone(THIS_VERSION);
  app.metadata.version = version;
  const order = app.eventing.commerce[0].events.find(
    (e) => e.name === ORDER_EVENT,
  );
  order.fields = change(order.fields);
  return app;
}

const CREDENTIAL = {
  AIO_COMMERCE_AUTH_IMS_CLIENT_ID: "client",
  AIO_COMMERCE_AUTH_IMS_CLIENT_SECRETS: '["fake-test-secret-not-a-secret"]',
  AIO_COMMERCE_AUTH_IMS_ORG_ID: "ORG@AdobeOrg",
  AIO_COMMERCE_AUTH_IMS_SCOPES: '["openid"]',
  AIO_COMMERCE_AUTH_IMS_TECHNICAL_ACCOUNT_EMAIL: "t@techacct.adobe.com",
  AIO_COMMERCE_AUTH_IMS_TECHNICAL_ACCOUNT_ID: "T@techacct.adobe.com",
};
const REQUEST = {
  appData: {
    consumerOrgId: "1",
    orgName: "Org",
    projectId: "2",
    projectName: "Project",
    projectTitle: "Project",
    workspaceId: "3",
    workspaceName: "Stage",
    workspaceTitle: "Stage",
  },
  commerceBaseUrl: COMMERCE_URL,
  commerceEnv: "saas",
  ioEventsEnv: "prod",
  ioEventsUrl: "https://events.example",
};
const POST_DEPLOY = {
  "x-aio-commerce-installation-invocation-source": "post-app-deploy",
};

let adobe;
let deploys = 0;

/** Deploy the app and let its installer run to the end, as the deploy's own hook does. */
async function deploy(appConfig, headers = POST_DEPLOY) {
  deploys += 1;
  vi.stubEnv("__OW_ACTION_VERSION", `0.0.${deploys}`);
  const main = installationRuntimeAction({ appConfig });
  const answer = await main({
    ...CREDENTIAL,
    ...REQUEST,
    __ow_headers: {
      authorization: "Bearer token",
      "content-type": "application/json",
      ...headers,
    },
    __ow_method: "post",
    __ow_path: "/",
  });
  const [execution] = box.invoked.splice(0);
  return { answer, finished: execution ? await main(execution) : null };
}

beforeEach(async () => {
  box.files.clear();
  box.state = fakeState();
  adobe = inMemoryAdobe();
  vi.stubGlobal("fetch", adobe.fetch);
  vi.stubEnv("__OW_NAMESPACE", "ns");
  vi.stubEnv("__OW_DEADLINE", String(Date.now() + 600_000));
  const { finished } = await deploy(
    appWith(INSTALLED_VERSION, (fields) =>
      fields.filter((f) => !ADDED.includes(f.name)),
    ),
    {},
  );
  expect(finished).toMatchObject({ statusCode: 200 });
  adobe.writes.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Given a store installed before the order event carried discount and tax", () => {
  test("Then redeploying this version adds both fields to the subscription it has", async () => {
    expect(adobe.fieldsOf(ORDER_SAVED)).not.toContain(ADDED[0]);
    const delivering = structuredClone(adobe.registrations);

    const { answer } = await deploy(THIS_VERSION);

    expect(answer.statusCode).toBe(STARTED);
    expect(adobe.fieldsOf(ORDER_SAVED)).toEqual(expect.arrayContaining(ADDED));
    // In place: never deleted, so no event is lost; nothing new delivers it, so none comes twice.
    expect(adobe.writes).toEqual([["update", ORDER_SAVED]]);
    expect(adobe.registrations).toEqual(delivering);
  });

  test("Then an upgrade Commerce refuses leaves the event as it was, and the next deploy finishes it", async () => {
    const before = adobe.fieldsOf(ORDER_SAVED);
    adobe.refuseUpdates(true);
    const { finished } = await deploy(THIS_VERSION);
    expect(finished.error.statusCode).toBe(FAILED);
    expect(adobe.fieldsOf(ORDER_SAVED)).toEqual(before);

    adobe.refuseUpdates(false);
    await deploy(THIS_VERSION);
    expect(adobe.fieldsOf(ORDER_SAVED)).toEqual(expect.arrayContaining(ADDED));
    expect(adobe.writes).toEqual([["update", ORDER_SAVED]]);
  });
});

// Why registered-app.json exists (test/registered-app.test.js): the two ways a changed field
// goes wrong in Adobe's library. If a later library version changes either, these say so.
describe("Given a field change the library does not carry safely", () => {
  test("Then an unchanged version changes nothing: the library answers already-current", async () => {
    const { answer } = await deploy(
      appWith(INSTALLED_VERSION, (fields) => fields),
    );
    expect(answer.error).toMatchObject({
      body: { reason: "already-current" },
      statusCode: CONFLICT,
    });
    expect(adobe.writes).toEqual([]);
  });

  test("Then a dropped field deletes the subscription and makes it again", async () => {
    await deploy(appWith("9.0.0", (fields) => fields.slice(1)));
    expect(adobe.writes).toEqual([
      ["delete", ORDER_SAVED],
      ["create", ORDER_SAVED],
    ]);
  });
});
