/*
 * What this app registers in Commerce, as last recorded in registered-app.json, against what it
 * registers now (Demo Builder AB-90).
 *
 * Adobe's app library brings an installed store to a new version only when `metadata.version`
 * changed, and it changes an event in place only while fields are added: a dropped field or
 * rule, or another provider, deletes the subscription and makes it again, and an event raised in
 * between is lost (test/installation/event-fields-upgrade.test.js runs the library to show the
 * first two). Twice a field was added under an unchanged version and no installed store got it.
 * So the record may only be replaced by a higher version that drops nothing, and
 * test/registered-app.test.js fails while the record and the app disagree.
 *
 *   npm run registration:record    after a change to app.commerce.config.ts and its version
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const MANIFEST = new URL(
  "../src/commerce-extensibility-1/.generated/app.commerce.manifest.json",
  import.meta.url,
);
const RECORD = new URL("../registered-app.json", import.meta.url);

const readJson = (url) => JSON.parse(readFileSync(url, "utf8"));

/**
 * @param {object} manifest the generated app manifest
 * @returns {{ version: string, fingerprint: string, events: Object<string, string[]> }} the
 *   fingerprint covers everything the app registers; `events` is what must stay with each event:
 *   its provider, its fields by name, and its rules by field and operator
 */
export function registrationOf({ metadata, ...registered }) {
  const { commerce = [], external = [] } = registered.eventing ?? {};
  const events = [...commerce, ...external].flatMap(
    ({ events: own, provider }) =>
      own.map((event) => [
        event.name,
        [
          `provider ${provider.key}`,
          ...(event.fields ?? []).map((field) => field.name),
          ...(event.rules ?? []).map(
            (rule) => `rule ${rule.field} ${rule.operator}`,
          ),
        ],
      ]),
  );
  return {
    events: Object.fromEntries(events),
    fingerprint: createHash("sha256")
      .update(JSON.stringify(registered))
      .digest("hex"),
    version: metadata.version,
  };
}

const isHigher = (version, than) =>
  version.localeCompare(than, "en", { numeric: true }) > 0;

/**
 * Why an installed store would not safely get what the app registers now, in words.
 * @param {ReturnType<typeof registrationOf>} recorded
 * @param {ReturnType<typeof registrationOf>} now
 * @returns {string[]} empty when it would
 */
export function registrationProblems(recorded, now) {
  const problems = [];
  for (const [name, carried] of Object.entries(recorded.events)) {
    const dropped = carried.filter(
      (one) => now.events[name] && !now.events[name].includes(one),
    );
    if (dropped.length > 0) {
      problems.push(
        `${name} no longer has ${dropped.join(", ")}. Keep it: dropping it deletes the subscription on every installed store and makes it again, and an event raised in between is lost.`,
      );
    }
  }
  if (
    now.fingerprint !== recorded.fingerprint &&
    !isHigher(now.version, recorded.version)
  ) {
    problems.push(
      `What the app registers changed, but its version did not go above ${recorded.version}. Raise metadata.version in app.commerce.config.ts, or no installed store gets the change.`,
    );
  }
  return problems;
}

export const recordedRegistration = () => readJson(RECORD);
export const currentRegistration = () => registrationOf(readJson(MANIFEST));

if (import.meta.main) {
  const now = currentRegistration();
  const problems = registrationProblems(recordedRegistration(), now);
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  writeFileSync(RECORD, `${JSON.stringify(now, null, 2)}\n`);
  console.log(`registered-app.json records version ${now.version}`);
}
