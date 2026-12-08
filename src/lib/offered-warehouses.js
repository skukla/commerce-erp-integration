/*
 * The warehouses the Move stock page offers with several ERPs (Demo Builder AB-88): those the
 * ERP owning the selected products holds, not the other ERP's. Each ERP says which warehouses
 * it has (`GET health`, structure.warehouses, with the quantity it has in each). A warehouse no
 * ERP has heard of is offered too: the demo setup makes an empty one for an ERP and fills it
 * with this page (docs/demo-setup.md, story 1).
 * Pure over the readers it is handed, so it is tested without either system.
 */

/**
 * Commerce's Default Source, which every store has and none can delete. It is no ERP's: products
 * start there, and moving them back is how the setup is undone.
 */
const DEFAULT_SOURCE = "default";

/** One ERP's own warehouses, or an error naming the ERP that did not say. */
async function warehousesOf(entry, healthOf) {
  const health = await healthOf(entry).catch(() => null);
  if (!health?.ok) {
    throw new Error(
      `${entry.name} did not answer, so which warehouses are its own is not known. Try again when it answers.`,
    );
  }
  return health.data?.structure?.warehouses ?? [];
}

/**
 * Who holds each warehouse: the ERPs with stock there, or when none has, the ERPs that list it.
 * Stock comes first because an ERP never forgets a warehouse it once heard of, so a wrong move
 * put right would otherwise share the other ERP's warehouse for good.
 * @returns {(code: string) => string[]} the holding ERPs' ids
 */
function holdersOf(erps, lists) {
  return (code) => {
    const listing = erps.flatMap((entry, i) => {
      const own = lists[i].find((warehouse) => warehouse.code === code);
      return own ? [{ id: entry.id, stocked: own.stock > 0 }] : [];
    });
    const stocking = listing.filter((one) => one.stocked);
    return (stocking.length > 0 ? stocking : listing).map((one) => one.id);
  };
}

/**
 * @param {object} params action params
 * @param {{ erps: import("#adapters/contract").ErpEntry[], productIds: string[],
 *   sources: Array<{ code: string, name: string }> }} request the listed ERPs, the selected
 *   products and the store's warehouses
 * @param {object} deps `{ skusForProductIds(params, ids), ownerOf(params, sku), healthOf(entry) }`:
 *   `ownerOf` answers the one ERP owning a SKU (`{ id, name }`) or null
 * @returns {Promise<{ owners: string[], sources: Array<{ code: string, name: string }> }>} the
 *   owning ERPs' names, and the warehouses every one of them may move stock between
 */
export async function offeredWarehouses(
  params,
  { erps, productIds, sources },
  deps,
) {
  const skus = await deps.skusForProductIds(params, productIds);
  const owners = new Map();
  for (const sku of skus) {
    // biome-ignore lint/performance/noAwaitInLoops: answered from one search for all the SKUs
    const owner = await deps.ownerOf(params, sku);
    if (owner) {
      owners.set(owner.id, owner.name);
    }
  }
  if (owners.size === 0) {
    // No ERP is told of this move, so no ERP's warehouses limit it.
    return { owners: [], sources };
  }
  const lists = await Promise.all(
    erps.map((entry) => warehousesOf(entry, deps.healthOf)),
  );
  const holders = holdersOf(erps, lists);
  return {
    owners: [...owners.values()],
    sources: sources.filter(({ code }) => {
      const holding = holders(code);
      return (
        code === DEFAULT_SOURCE ||
        holding.length === 0 ||
        [...owners.keys()].every((id) => holding.includes(id))
      );
    }),
  };
}
