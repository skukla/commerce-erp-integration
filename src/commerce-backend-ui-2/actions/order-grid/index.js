import {
  errorGridResponse,
  okGridResponse,
  parseGridRequest,
} from "@adobe/aio-commerce-sdk/admin-ui/grid-columns";

import appConfig from "#app.commerce.config";
import { loadErps } from "#lib/erps";
import { readRecord } from "#lib/history";
import { orderGridCell, partsNumbersCell } from "#lib/order-grid";
import { readOrderParts } from "#lib/order-parts";
import { partsSummary } from "#lib/order-parts-view";

const [COLUMN_ID, PARTS_COLUMN_ID] =
  appConfig.adminUi.order.gridColumns.columns.map((column) => column.id);

async function severalErps(params) {
  const erps = await loadErps(params).catch(() => []);
  return erps.length > 1 ? erps : null;
}

async function main(params) {
  try {
    const { ids } = parseGridRequest(params);
    const erps = await severalErps(params);
    const data = {};
    for (const id of ids) {
      // biome-ignore lint/performance/noAwaitInLoops: two small reads per visible order
      const record = await readOrderParts(id).catch(() => undefined);
      const cell =
        (erps && partsNumbersCell(record, erps)) ??
        orderGridCell(await readRecord(`order.${id}`));
      const parts = record ? partsSummary(record) : undefined;
      const row = {
        ...(cell ? { [COLUMN_ID]: cell } : {}),
        ...(parts ? { [PARTS_COLUMN_ID]: parts } : {}),
      };
      if (Object.keys(row).length > 0) {
        data[id] = row;
      }
    }
    return okGridResponse(data);
  } catch (error) {
    return errorGridResponse(400, error.message);
  }
}

export { main };
