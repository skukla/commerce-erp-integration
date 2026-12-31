import { useCallback } from "react";

import { ErpChip } from "#web/components/controls.jsx";
import { SidePanel } from "#web/components/side-panel.jsx";
import { nextPublishText, scheduledRunRows } from "#web/scheduled-view.js";
import { clockTime, dayAndTime } from "#web/time-view.js";

const capitalized = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function CompanyMatch({ company, onOpen }) {
  const open = useCallback(
    () => onOpen({ id: company.id, kind: "company" }),
    [company.id, onOpen],
  );
  return (
    <li>
      <button onClick={open} type="button">
        {company.name}
        <small>Commerce company {company.id}</small>
      </button>
    </li>
  );
}

export function CompaniesPanel({ matches, onClose, onOpen, text }) {
  return (
    <SidePanel
      kicker="Companies"
      onClose={onClose}
      sub={`${matches.length} companies in Commerce have “${text}” in their name`}
      title={`Companies named “${text}”`}>
      <ul className="matches">
        {matches.map((company) => (
          <CompanyMatch company={company} key={company.id} onOpen={onOpen} />
        ))}
      </ul>
    </SidePanel>
  );
}

export function problemNote(row) {
  if (!row?.problem) {
    return null;
  }
  if (row.entry.outcome === "refused" || row.entry.outcome === "dropped") {
    return "Refused updates are not sent again by themselves. Fix the cause, then Retry.";
  }
  return row.retry
    ? "It is sent again by itself for up to a day; Retry sends it now."
    : "It is sent again by itself for up to a day.";
}

function RecordSub({ erpInfo, now, row }) {
  const erps = row.erpIds
    .map((id) => erpInfo.erps.find((erp) => erp.id === id))
    .filter(Boolean);
  const when = dayAndTime(row.at, now);
  return (
    <>
      {row.direction === "from" ? "From " : "To "}
      {erps.length > 0
        ? erps.map((erp) => (
            <ErpChip colors={erpInfo.colors} erp={erp} full key={erp.id} />
          ))
        : "the ERP"}{" "}
      {when}
    </>
  );
}

export function RecordPanel({ erpInfo, extra, foot, now, onClose, row }) {
  const { entry } = row;
  const facts = [
    ["Kind", row.typeLabel],
    ["About", entry.ref || "–"],
    ["Result", row.detail ? `${row.result}: ${row.detail}` : row.result],
    ["Tries", String(entry.attempts ?? 1)],
    ["First", dayAndTime(entry.firstAt ?? entry.lastAt, now)],
    ["Last", dayAndTime(entry.lastAt, now)],
  ];
  return (
    <SidePanel
      foot={foot}
      kicker={`${row.direction === "from" ? "ERP update" : "Sent to the ERP"} · ${row.result.toLowerCase()}`}
      onClose={onClose}
      sub={<RecordSub erpInfo={erpInfo} now={now} row={row} />}
      title={row.sentence}>
      <table className="compare">
        <tbody>
          {facts.map(([label, value]) => (
            <tr key={label}>
              <th>{label}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {extra}
    </SidePanel>
  );
}

export function ResetPanel({ erpInfo, now, onClose, row }) {
  return (
    <SidePanel
      kicker="Demo reset"
      onClose={onClose}
      sub={`${capitalized(dayAndTime(row.at, now))} · ${erpInfo.several ? "every ERP" : erpInfo.erps[0].name}`}
      title="Reset from Demo Builder">
      <p className="headline">{row.sentence}</p>
      <p className="note">
        A reset clears Activity and each scheduled job's last run and leaves
        this one line. Nothing can be retried from it.
      </p>
    </SidePanel>
  );
}

export function ScheduledPanel({ now, onClose, runs }) {
  const when = (iso) => capitalized(dayAndTime(iso, now));
  const [row] = scheduledRunRows(runs, when);
  const next = nextPublishText(runs, now, (iso) => clockTime(iso));
  return (
    <SidePanel
      kicker="Scheduled run"
      onClose={onClose}
      sub={row.schedule}
      title="Price publish">
      <table className="compare">
        <tbody>
          <tr>
            <th>What it does</th>
            <td>
              Copies each ERP’s customer prices in force into Commerce’s shared
              catalogs
            </td>
          </tr>
          <tr>
            <th>Last run</th>
            <td>{row.lastRun}</td>
          </tr>
          <tr>
            <th>Last change</th>
            <td>{row.lastChange}</td>
          </tr>
          <tr>
            <th>Next run</th>
            <td>{next}</td>
          </tr>
        </tbody>
      </table>
      <p className="note">
        Its schedule is set in Settings, under Schedules. An App Builder alarm
        checks every five minutes and runs it when it is due.
      </p>
    </SidePanel>
  );
}
