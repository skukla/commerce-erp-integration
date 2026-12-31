import { useCallback, useMemo } from "react";

import { AdminRefresh } from "#web/components/admin/admin-refresh.jsx";
import { ErpName } from "#web/components/controls.jsx";
import { useLiveMap } from "#web/components/use-live-map.js";
import {
  arrowPathKey,
  MAP_ARROW_PATHS,
  MAP_ENTRIES,
  MAP_ICON_PATHS,
} from "#web/data-map-view.js";

function MapIcon({ entryId }) {
  return (
    <span className="map-icon">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d={MAP_ICON_PATHS[entryId]} />
      </svg>
    </span>
  );
}

function MapArrow({ dir, moves }) {
  return (
    <span className="map-arrow">
      <svg
        aria-hidden="true"
        className="dm-svg"
        data-dir={dir}
        viewBox="0 0 160 20">
        <path d={MAP_ARROW_PATHS[arrowPathKey(dir)]} />
      </svg>
      <span>{moves}</span>
    </span>
  );
}

function MapGridHead({ colors, erps }) {
  return (
    <div className="mg-head">
      <span className="map-col map-col-c">Commerce</span>
      <span />
      {erps.map((erp) => (
        <span key={erp.id}>
          <ErpName colors={colors} erp={erp} />
        </span>
      ))}
    </div>
  );
}

function ExampleCell({ cell, onOpen }) {
  const [value, note, open] = cell;
  const isEmpty = value === null || value === undefined;
  const click = useCallback(() => onOpen(open), [onOpen, open]);
  if (!open) {
    return (
      <span className={isEmpty ? "ex-cell is-empty" : "ex-cell"}>
        <strong>{isEmpty ? "—" : value}</strong>
        <small>{note}</small>
      </span>
    );
  }
  return (
    <button className="ex-cell" onClick={click} type="button">
      <strong>{value}</strong>
      <small>{note}</small>
    </button>
  );
}

function ExampleRow({ entry, erps, onOpen, row }) {
  return (
    <div className="mg-row">
      <div className="mg-line">
        <span className="ex-lead">
          <MapIcon entryId={entry.id} />
          <ExampleCell cell={row.commerce} onOpen={onOpen} />
        </span>
        <MapArrow dir={entry.dir} moves={entry.moves} />
        {erps.map((erp) => (
          <ExampleCell cell={row.erps[erp.id]} key={erp.id} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

export function DataMapTab({ api, erpInfo, history, onOpen, refresh, scopes }) {
  const erps = useMemo(() => erpInfo.erps.slice(0, 2), [erpInfo.erps]);
  const { placeholder, rows } = useLiveMap({ api, erps, history, scopes });
  return (
    <>
      <div className="adm-tab-tools">
        <p className="dm-caption">
          What each system calls the same thing, with its newest real record.
          Click one to open it.
        </p>
        <AdminRefresh {...refresh} />
      </div>
      <section className="map-grid is-examples">
        <MapGridHead colors={erpInfo.colors} erps={erps} />
        {MAP_ENTRIES.map((entry) => (
          <ExampleRow
            entry={entry}
            erps={erps}
            key={entry.id}
            onOpen={onOpen}
            row={rows?.[entry.id] ?? placeholder}
          />
        ))}
      </section>
    </>
  );
}
