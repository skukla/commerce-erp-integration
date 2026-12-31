import {
  productAttributes,
  productAttributesOfSkus,
  websiteCodesOf,
  websiteCodesOfSkus,
} from "#lib/commerce";

const keyOf = (sku) => String(sku).toLowerCase();

function batchedReader(readMany, whenAbsent, expected) {
  const known = new Map();
  const asked = new Set();
  return async (params, sku) => {
    const key = keyOf(sku);
    if (!asked.has(key)) {
      const pending = [...new Set([...expected, sku])].filter(
        (s) => !asked.has(keyOf(s)),
      );
      const found = await readMany(params, pending);
      for (const s of pending) {
        asked.add(keyOf(s));
      }
      for (const [s, value] of found) {
        known.set(keyOf(s), value);
      }
    }
    if (!known.has(key)) {
      known.set(key, await whenAbsent(params, sku));
    }
    return known.get(key);
  };
}

export function ownershipReaders() {
  const expected = new Set();
  return {
    expect: (skus) => {
      for (const sku of skus) {
        if (sku) {
          expected.add(String(sku));
        }
      }
    },
    productAttributes: batchedReader(
      productAttributesOfSkus,
      productAttributes,
      expected,
    ),
    websiteCodesOf: batchedReader(websiteCodesOfSkus, websiteCodesOf, expected),
  };
}
