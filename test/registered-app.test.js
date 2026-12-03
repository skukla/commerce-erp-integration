/*
 * A change to what the app registers in Commerce reaches every installed store, and loses no
 * event on the way (scripts/registration.mjs; Demo Builder AB-90).
 */
import {
  currentRegistration,
  recordedRegistration,
  registrationOf,
  registrationProblems,
} from "../scripts/registration.mjs";

const ORDER = "observer.sales_order_save_commit_after";
const NOT_RAISED = /did not go above 0\.9\.2/u;
const DROPPED = /no longer has id\./u;

const app = (version, fields, rules, provider = "commerce") =>
  registrationOf({
    eventing: {
      commerce: [
        {
          events: [
            { fields: fields.map((name) => ({ name })), name: ORDER, rules },
          ],
          provider: { key: provider },
        },
      ],
    },
    metadata: { version },
  });

describe("Given what the app registers", () => {
  test("Then it is what registered-app.json records (else: npm run registration:record)", () => {
    const now = currentRegistration();
    expect(registrationProblems(recordedRegistration(), now)).toEqual([]);
    expect(recordedRegistration()).toEqual(now);
  });
});

describe("Given a changed registration", () => {
  const installed = app("0.9.2", ["id"]);

  test("Then a field added under a higher version is safe", () => {
    expect(
      registrationProblems(installed, app("0.10.0", ["id", "name"])),
    ).toEqual([]);
  });

  test("Then a field added under the same or a lower version is refused", () => {
    for (const version of ["0.9.2", "0.9.1"]) {
      expect(
        registrationProblems(installed, app(version, ["id", "name"])),
      ).toEqual([expect.stringMatching(NOT_RAISED)]);
    }
  });

  test("Then a renamed field is refused whatever the version", () => {
    expect(
      registrationProblems(installed, app("1.0.0", ["entity_id"])),
    ).toEqual([expect.stringMatching(DROPPED)]);
  });

  test("Then a dropped rule is refused, as a dropped field is", () => {
    const rule = { field: "qty", operator: "lessThan", value: "5" };
    expect(
      registrationProblems(app("0.9.2", ["id"], [rule]), app("1.0.0", ["id"])),
    ).toEqual([expect.stringContaining("rule qty lessThan")]);
  });

  // The library removes the old provider with all its subscriptions before making the new one.
  test("Then an event moved to another provider is refused, the ERP's events too", () => {
    expect(
      registrationProblems(installed, app("1.0.0", ["id"], undefined, "shop")),
    ).toEqual([expect.stringContaining("provider commerce")]);
    const fromErp = (version, key) =>
      registrationOf({
        eventing: {
          external: [{ events: [{ name: "stock" }], provider: { key } }],
        },
        metadata: { version },
      });
    expect(
      registrationProblems(fromErp("0.9.2", "erp"), fromErp("1.0.0", "sap")),
    ).toEqual([expect.stringContaining("provider erp")]);
  });

  test("Then an event removed whole is the app no longer wanting it, and is allowed", () => {
    const without = registrationOf({
      eventing: { commerce: [] },
      metadata: { version: "0.10.0" },
    });
    expect(registrationProblems(installed, without)).toEqual([]);
  });
});
