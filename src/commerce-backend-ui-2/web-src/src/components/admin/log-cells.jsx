import { AdminStatus } from "#web/components/admin/admin-status.jsx";
import { shortName } from "#web/history-view.js";
import { clockTime, dateText } from "#web/time-view.js";

const ARROW = { from: "←", to: "→" };
const ARROW_LABEL = { from: "from", to: "to" };

function ErpCell({ erpInfo, row }) {
  if (row.everyErp) {
    return erpInfo.several ? "All ERPs" : erpInfo.erps[0].name;
  }
  if (row.unnamed) {
    return <span className="adm-muted">Not named</span>;
  }
  const names = row.erpIds
    .map((id) => erpInfo.erps.find((erp) => erp.id === id))
    .filter(Boolean)
    .map((erp) => shortName(erp.name))
    .join(", ");
  const arrow = ARROW[row.direction];
  return (
    <>
      {arrow && (
        <span
          aria-label={ARROW_LABEL[row.direction]}
          className="adm-arrow"
          role="img">
          {arrow}
        </span>
      )}
      {names}
    </>
  );
}

function RecordCell({ row }) {
  const commerce = row.commerce || row.missing.commerce;
  const erp = row.erpRecord || row.missing.erp;
  return (
    <>
      {commerce && (
        <span className={row.commerce ? "adm-link" : "adm-missing"}>
          {commerce}
        </span>
      )}
      {erp && (
        <span className={row.erpRecord ? "adm-under" : "adm-under adm-missing"}>
          {erp}
        </span>
      )}
    </>
  );
}

function ResultCell({ row }) {
  return (
    <>
      <AdminStatus tone={row.tone}>{row.result}</AdminStatus>
      {row.reason && <span className="adm-reason">{row.reason}</span>}
    </>
  );
}

export const LOG_COLUMNS = Object.freeze({
  date: { id: "date", name: "Date", width: 120 },
  details: { id: "details", name: "Details" },
  erp: { id: "erp", name: "ERP", width: 190 },
  record: { id: "record", isRowHeader: true, name: "Record", width: 250 },
  result: { id: "result", name: "Result", width: 270 },
  time: { id: "time", name: "Time", width: 100 },
});

export const LOG_CELLS = Object.freeze({
  date: (row) => dateText(row.at),
  details: (row) => row.details || null,
  erp: (row, erpInfo) => <ErpCell erpInfo={erpInfo} row={row} />,
  record: (row) => <RecordCell row={row} />,
  result: (row) => <ResultCell row={row} />,
  time: (row) => clockTime(row.at),
});
