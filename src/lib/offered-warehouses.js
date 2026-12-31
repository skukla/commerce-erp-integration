const DEFAULT_SOURCE = "default";

async function warehousesOf(entry, healthOf) {
  const health = await healthOf(entry).catch(() => null);
  if (!health?.ok) {
    throw new Error(
      `${entry.name} did not answer, so which warehouses are its own is not known. Try again when it answers.`,
    );
  }
  return health.data?.structure?.warehouses ?? [];
}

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
