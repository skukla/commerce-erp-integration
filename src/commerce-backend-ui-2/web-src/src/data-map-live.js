import { SINGLE_ERP_ID } from "#web/overview-view.js";
import { clockTime } from "#web/time-view.js";

const empty = (note) => [null, note, null];

export const NO_RECORD = "No record yet";
export const NOT_READ = "Could not be read";

function each(erps, cell) {
  return Object.fromEntries(erps.map((erp) => [erp.id, cell]));
}

export function emptyRow(erps, note = NO_RECORD) {
  return { commerce: empty(note), erps: each(erps, empty(note)) };
}

function erpIdsOf(entry) {
  const ids = entry.erpIds ?? [];
  if (ids.length > 0) {
    return ids;
  }
  return [entry.event?.data?.erpId ?? SINGLE_ERP_ID];
}

function erpIdIn(erps, id) {
  return erps.length === 1 ? erps[0].id : id;
}

function rowOf(lookup, label) {
  return (lookup?.rows ?? []).find((row) => row.label === label) ?? {};
}

export function mapPicks(history, keyMap) {
  const newest = (test) => history.find((e) => e.ref && test(e));
  const customer = keyMap.find((pair) => pair.kind === "customer");
  return {
    companyId:
      newest((e) => e.company?.id)?.company.id ?? customer?.commerce ?? null,
    contract:
      newest((e) => e.kind === "contract" && e.outcome === "applied") ?? null,
    order:
      newest((e) => e.kind === "order" && e.outcome === "sent")?.ref ?? null,
    payment:
      newest((e) => e.kind === "payment" && e.outcome === "applied") ?? null,
    sku:
      newest((e) => ["product", "stock", "product-changed"].includes(e.kind))
        ?.ref ?? null,
  };
}

export function companyRow(lookup, erps, keyMap) {
  const id = lookup.key;
  const open = { id, kind: "company" };
  const perErp = lookup.erps ?? [{ ...lookup, erpId: erps[0].id }];
  const name = rowOf(perErp[0], "Name").commerce;
  const limit = rowOf(perErp[0], "Credit limit").commerce;
  const numberIn = (erpId) =>
    keyMap.find(
      (pair) =>
        pair.kind === "customer" &&
        pair.commerce === id &&
        erpIdIn(erps, pair.erpId ?? SINGLE_ERP_ID) === erpId,
    )?.erp;
  return {
    commerce: name
      ? [name, limit ? `credit limit ${limit}` : "no credit limit", open]
      : empty("not in Commerce"),
    erps: Object.fromEntries(
      erps.map((erp) => {
        const side = perErp.find((s) => s.erpId === erp.id);
        const number = numberIn(erp.id);
        const erpLimit = rowOf(side, "Credit limit").erp;
        const cell = number
          ? [
              `Customer ${number}`,
              erpLimit ? `credit limit ${erpLimit}` : "no credit limit",
              open,
            ]
          : empty("not a customer here");
        return [erp.id, cell];
      }),
    ),
  };
}

function productErp(lookup, erps) {
  return erps.length === 1 ? erps[0].id : (lookup.owner?.id ?? null);
}

function ownerCell(erp, owner, lookup, cell, notOwned) {
  if (erp.id !== owner) {
    return empty(notOwned);
  }
  return lookup.found?.erp ? cell : empty("not in this ERP");
}

export function productRow(lookup, erps) {
  const sku = lookup.key;
  const open = { kind: "product", sku };
  const price = rowOf(lookup, "Price");
  const owner = productErp(lookup, erps);
  return {
    commerce: lookup.found?.commerce
      ? [sku, `price ${price.commerce ?? "not set"}`, open]
      : empty("not in Commerce"),
    erps: Object.fromEntries(
      erps.map((erp) => [
        erp.id,
        ownerCell(
          erp,
          owner,
          lookup,
          [`Item ${sku}`, `list price ${price.erp ?? "not set"}`, open],
          "not its product",
        ),
      ]),
    ),
  };
}

export function stockRow(lookup, erps) {
  const sku = lookup.key;
  const open = { kind: "product", sku };
  const stock = rowOf(lookup, "Stock");
  const [onHand, ...rest] = String(
    rowOf(lookup, "Availability").erp ?? "",
  ).split(" · ");
  const owner = productErp(lookup, erps);
  return {
    commerce: lookup.found?.commerce
      ? [sku, stock.commerce ?? "no stock", open]
      : empty("not in Commerce"),
    erps: Object.fromEntries(
      erps.map((erp) => [
        erp.id,
        ownerCell(
          erp,
          owner,
          lookup,
          [onHand, rest.join(", "), open],
          "not its warehouse",
        ),
      ]),
    ),
  };
}

export function pricesRow(entry, erps) {
  const data = entry.event?.data ?? {};
  const lines = Array.isArray(data.lines) ? data.lines.length : 0;
  const partner = data.partnerId ?? entry.ref;
  const { company } = entry;
  const open = company?.id ? { id: company.id, kind: "company" } : null;
  const from = erpIdIn(erps, erpIdsOf(entry)[0]);
  const plural = lines === 1 ? "price" : "prices";
  return {
    commerce: company?.name
      ? [company.name, `${lines} company ${plural}`, open]
      : empty("no company paired"),
    erps: Object.fromEntries(
      erps.map((erp) => [
        erp.id,
        erp.id === from
          ? [`Price list for ${partner}`, `${lines} ${plural} in force`, open]
          : empty("no prices for this company"),
      ]),
    ),
  };
}

function salesOrders(summary, erps) {
  if (!summary.erps) {
    return {
      [erps[0].id]: { number: summary.erpNumber, status: summary.erpStatus },
    };
  }
  return Object.fromEntries(
    erps
      .map((erp) => [
        erp.id,
        summary.erps.find((side) => side.name === erp.name),
      ])
      .filter(([, side]) => side),
  );
}

export function orderRow(ref, trace, erps) {
  const open = { kind: "trace", ref };
  const { summary } = trace;
  const orders = salesOrders(summary, erps);
  return {
    commerce: summary.incrementId
      ? [`Order ${ref}`, summary.commerceStatus ?? "no status", open]
      : empty("not in Commerce"),
    erps: Object.fromEntries(
      erps.map((erp) => {
        const side = orders[erp.id];
        return [
          erp.id,
          side?.number
            ? [
                `Sales order ${side.number}`,
                side.status ?? side.part ?? "",
                open,
              ]
            : empty("no part of this order"),
        ];
      }),
    ),
  };
}

function fulfilled(history, ref, erpId, erps) {
  const at = (kind) =>
    history.find(
      (e) =>
        e.direction === "from-erp" &&
        e.kind === kind &&
        e.ref === ref &&
        erpIdsOf(e).some((id) => erpIdIn(erps, id) === erpId),
    )?.lastAt;
  return { invoiced: at("invoice"), shipped: at("shipment") };
}

export function fulfilRow(ref, history, erps, timeZone) {
  const open = { kind: "trace", ref };
  const time = (iso) => clockTime(iso, timeZone);
  const sides = Object.fromEntries(
    erps.map((erp) => [erp.id, fulfilled(history, ref, erp.id, erps)]),
  );
  const done = Object.values(sides);
  const shipped = done.filter((s) => s.shipped).length;
  const invoiced = done.filter((s) => s.invoiced).length;
  const counted = (n, what) =>
    erps.length === 1 || n === erps.length
      ? what
      : `${n} of ${erps.length} parts ${what}`;
  const commerceNote = [
    shipped > 0 ? counted(shipped, "shipped") : "not shipped yet",
    ...(invoiced > 0 ? [counted(invoiced, "invoiced")] : []),
  ].join(", ");
  return {
    commerce: [`Order ${ref}`, commerceNote, open],
    erps: Object.fromEntries(
      erps.map((erp) => {
        const side = sides[erp.id];
        return [
          erp.id,
          [
            side.shipped ? `Shipped ${time(side.shipped)}` : "Not shipped yet",
            side.invoiced ? `invoiced ${time(side.invoiced)}` : "not invoiced",
            open,
          ],
        ];
      }),
    ),
  };
}

export function websitesOf(scopes) {
  const found = [];
  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      if (node.level === "website" && node.code !== "admin") {
        found.push({ code: node.code, label: node.label });
      }
      walk(node.children);
    }
  };
  walk(scopes);
  return found;
}

export function websiteRow(websites, perErp, erps) {
  const filed = (code) =>
    erps.filter((erp) => perErp[erp.id]?.websites?.[code]?.structure_sales_org)
      .length;
  const most = Math.max(0, ...websites.map((w) => filed(w.code)));
  const site = websites.find((w) => filed(w.code) === most);
  if (!site) {
    return emptyRow(erps);
  }
  return {
    commerce: [site.label, `code ${site.code}`, null],
    erps: Object.fromEntries(
      erps.map((erp) => {
        const values = perErp[erp.id]?.websites?.[site.code] ?? {};
        return [
          erp.id,
          values.structure_sales_org
            ? [
                `Sales org ${values.structure_sales_org}`,
                values.structure_sales_org_name ?? "",
                null,
              ]
            : empty("no sales organization"),
        ];
      }),
    ),
  };
}

export function paymentRow(entry, erps) {
  const data = entry.event?.data ?? {};
  const open = { kind: "trace", ref: entry.ref };
  const from = erpIdIn(erps, erpIdsOf(entry)[0]);
  return {
    commerce: [`Order ${entry.ref}`, `paid ${data.amount}`, open],
    erps: Object.fromEntries(
      erps.map((erp) => [
        erp.id,
        erp.id === from
          ? [
              `Payment ${data.paymentNumber}`,
              `${data.amount} against its invoice`,
              open,
            ]
          : empty("no payment for this order"),
      ]),
    ),
  };
}
