import { useCallback } from "react";

import { ErpIdentity } from "#web/components/admin/erp-identity.jsx";
import { erpStatusLine } from "#web/overview-view.js";

export const TABS = Object.freeze([
  { id: "overview", label: "Overview" },
  { id: "activity", label: "Activity" },
  { id: "settings", label: "Settings" },
  { id: "data-map", label: "Data Map" },
]);

function ErpStatus({ colors, erp }) {
  return <ErpIdentity colors={colors} erp={erp} line={erpStatusLine(erp)} />;
}

function Tab({ attention, current, onSelect, tab }) {
  const select = useCallback(() => onSelect(tab.id), [onSelect, tab.id]);
  return (
    <button
      aria-current={current ? "page" : undefined}
      onClick={select}
      type="button">
      {tab.label}
      {tab.id === "overview" && attention > 0 && (
        <span className="tab-count">
          <span className="sr-only">, needs attention: </span>
          {attention}
        </span>
      )}
    </button>
  );
}

export function PageFrame({
  actions,
  attention,
  children,
  erpInfo,
  notice,
  onTab,
  tab,
}) {
  return (
    <div className="erp-page">
      <div className="band">
        <div className="band-erps">
          {erpInfo.erps.map((erp) => (
            <ErpStatus colors={erpInfo.colors} erp={erp} key={erp.id} />
          ))}
        </div>
        {actions && <div className="band-actions">{actions}</div>}
      </div>
      <nav aria-label="ERP Integration sections" className="tabs">
        {TABS.map((item) => (
          <Tab
            attention={attention}
            current={item.id === tab}
            key={item.id}
            onSelect={onTab}
            tab={item}
          />
        ))}
      </nav>
      {notice}
      <main>{children}</main>
    </div>
  );
}
