const CREDIT_HELD = "held";
const UNAVAILABLE = "unavailable";

function qtyOf(line) {
  return Number(line.qty_ordered ?? line.qty) || 0;
}

function priceOf(line) {
  return Number(line.base_price ?? line.price) || 0;
}

export function partNet(lines) {
  const sum = lines
    .filter((line) => !line.parent_item_id)
    .reduce((total, line) => total + qtyOf(line) * priceOf(line), 0);
  return Math.round(sum * 100) / 100;
}

export async function assessPlacement(order, deps) {
  const {
    splitByErp,
    companyIdOf,
    erpCustomerOf,
    creditCheck,
    availability,
    currency = "USD",
    logger,
  } = deps;
  const companyId = await companyIdOf(order);
  const parts = [...(await splitByErp(order))];
  const results = [];
  for (const { erp, lines } of parts) {
    const net = partNet(lines);
    // biome-ignore lint/performance/noAwaitInLoops: one ERP at a time, few ERPs
    const partnerId = companyId ? await erpCustomerOf(companyId, erp.id) : null;
    const askCredit = async () => {
      if (!partnerId) {
        return { net, reason: null, status: null };
      }
      try {
        const answer = await creditCheck(erp, partnerId, net, currency);
        return { net, reason: answer.reason ?? null, status: answer.status };
      } catch (error) {
        logger?.warn?.(
          `${erp.name} credit check unavailable: ${error.message}`,
        );
        return { net, reason: error.message, status: UNAVAILABLE };
      }
    };
    const askAvailability = async () => {
      try {
        return await availability(erp, lines);
      } catch (error) {
        logger?.warn?.(
          `${erp.name} availability unavailable: ${error.message}`,
        );
        return null;
      }
    };
    const [credit, promises] = await Promise.all([
      askCredit(),
      askAvailability(),
    ]);
    results.push({ credit, erpId: erp.id, erpName: erp.name, promises });
  }
  return { companyId, results };
}

export function creditVerdict(assessment) {
  const denied = assessment.results.filter(
    (result) => result.credit.status === CREDIT_HELD,
  );
  if (denied.length === 0) {
    return { block: false };
  }
  return {
    block: true,
    reason: denied
      .map((r) => r.credit.reason || `${r.erpName} declined`)
      .join("; "),
  };
}
