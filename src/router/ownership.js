import { OWNS, PRODUCT_MODES } from "#lib/structure";

const OWNERSHIP_KEYS = [
  "structure_owns",
  "structure_owns_attribute",
  "structure_owns_websites",
];

export const OWNER_ATTRIBUTE = "erp_owner";

export function ownershipOf(entry) {
  const own = entry.settings ?? {};
  if (own.structure_owns) {
    return Object.fromEntries(
      OWNERSHIP_KEYS.filter((key) => own[key] !== undefined).map((key) => [
        key,
        own[key],
      ]),
    );
  }
  return {
    structure_owns: OWNS.ATTRIBUTE,
    structure_owns_attribute: `${OWNER_ATTRIBUTE}=${entry.id}`,
  };
}

function byRuleKind(erps) {
  const specific = [];
  const all = [];
  const website = [];
  for (const entry of erps) {
    const mode = ownershipOf(entry).structure_owns;
    if (mode === OWNS.ATTRIBUTE) {
      specific.push(entry);
    } else if (PRODUCT_MODES.includes(mode)) {
      all.push(entry);
    } else {
      website.push(entry);
    }
  }
  return { all, specific, website };
}

async function owning(params, line, entries, ownsSku) {
  const owners = [];
  for (const entry of entries) {
    // biome-ignore lint/performance/noAwaitInLoops: one read per ERP, in list order
    if (await ownsSku(params, line.sku, ownershipOf(entry), line.websiteCode)) {
      owners.push(entry.id);
    }
  }
  return owners;
}

export async function ownersOfLine(params, line, erps, ownsSku) {
  const { all, specific, website } = byRuleKind(erps);
  for (const round of [specific, all, website]) {
    // biome-ignore lint/performance/noAwaitInLoops: each round is asked only when the one before owned nothing
    const owners = await owning(params, line, round, ownsSku);
    if (owners.length > 0) {
      return owners;
    }
  }
  return [];
}

export function ownersOf(params, sku, erps, ownsSku) {
  return ownersOfLine(params, { sku }, erps, ownsSku);
}
