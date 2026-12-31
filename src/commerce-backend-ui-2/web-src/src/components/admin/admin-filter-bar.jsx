import { useCallback, useId, useState } from "react";

import { AdminButton } from "#web/components/admin/admin-button.jsx";
import { AdminRefresh } from "#web/components/admin/admin-refresh.jsx";

function ActiveChip({ chip }) {
  return (
    <li className="adm-chip">
      {chip.label}
      <AdminButton
        label={`Remove ${chip.label}`}
        onPress={chip.onRemove}
        variant="tertiary">
        <span aria-hidden="true" className="adm-chip-remove">
          ×
        </span>
      </AdminButton>
    </li>
  );
}

export function AdminFilterBar({
  active,
  fields,
  initiallyOpen = false,
  onApply,
  onClearAll,
  onOpen,
  refresh,
  search,
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const panelId = useId();
  const toggle = useCallback(() => {
    if (!open) {
      onOpen();
    }
    setOpen((was) => !was);
  }, [onOpen, open]);
  const cancel = useCallback(() => setOpen(false), []);
  const apply = useCallback(() => {
    onApply();
    setOpen(false);
  }, [onApply]);
  return (
    <div className="adm-filter-bar">
      <div className="adm-filter-row">
        {search}
        <AdminRefresh {...refresh} />
        <AdminButton
          aria-controls={panelId}
          aria-expanded={open}
          onPress={toggle}>
          Filters
        </AdminButton>
      </div>
      {open && (
        <section aria-label="Filters" className="adm-filter-panel" id={panelId}>
          <div className="adm-filter-fields">{fields}</div>
          <div className="adm-filter-actions">
            <AdminButton onPress={cancel} variant="tertiary">
              Cancel
            </AdminButton>
            <AdminButton onPress={apply} variant="secondary">
              Apply Filters
            </AdminButton>
          </div>
        </section>
      )}
      {active.length > 0 && (
        <div className="adm-active">
          <strong className="adm-active-title">Active filters:</strong>
          <ul className="adm-active-list">
            {active.map((chip) => (
              <ActiveChip chip={chip} key={chip.id} />
            ))}
          </ul>
          <AdminButton onPress={onClearAll} variant="tertiary">
            Clear all
          </AdminButton>
        </div>
      )}
    </div>
  );
}
