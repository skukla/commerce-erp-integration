import { useCallback, useState } from "react";

import { LookupPanel } from "#web/components/panel-lookup.jsx";
import {
  CompaniesPanel,
  problemNote,
  RecordPanel,
  ResetPanel,
  ScheduledPanel,
} from "#web/components/panel-misc.jsx";
import { PublishPanel } from "#web/components/panel-publish.jsx";
import { TracePanel } from "#web/components/panel-trace.jsx";

function useRetry(api, row, onChanged, onError) {
  const [state, setState] = useState({ busy: false, said: null });
  const retry = useCallback(async () => {
    setState({ busy: true, said: null });
    try {
      const answer = await api.retry(row.retry);
      await onChanged();
      setState({ busy: false, said: answer?.message ?? "Sent again." });
    } catch (e) {
      onError(`Retry failed: ${e.message}`);
      setState({ busy: false, said: null });
    }
  }, [api, onChanged, onError, row]);
  return { ...state, retry };
}

export function PanelContent({
  api,
  erpInfo,
  now,
  onChanged,
  onClose,
  onError,
  onOpen,
  panel,
  runs,
}) {
  const { row } = panel;
  const { busy, retry, said } = useRetry(api, row, onChanged, onError);
  const foot = row?.retriable ? (
    <button
      className="btn btn-secondary"
      disabled={busy}
      onClick={retry}
      type="button">
      {busy ? "Retrying" : "Retry"}
    </button>
  ) : null;
  const note = problemNote(row);
  const extra = (
    <>
      {note && <p className="note">{note}</p>}
      {said && (
        <p className="note" role="status">
          {said}
        </p>
      )}
    </>
  );
  const common = { api, erpInfo, now, onClose, onError };
  switch (panel.kind) {
    case "trace":
      return (
        <TracePanel
          {...common}
          key={panel.ref}
          onChanged={onChanged}
          orderRef={panel.ref}
          trace={panel.trace}
        />
      );
    case "product":
    case "company":
      return (
        <LookupPanel
          {...common}
          answer={panel.answer}
          extra={extra}
          foot={foot}
          key={`${panel.kind}.${panel.sku ?? panel.id}`}
          query={
            panel.kind === "product"
              ? { sku: panel.sku }
              : { company: panel.id }
          }
        />
      );
    case "companies":
      return (
        <CompaniesPanel
          matches={panel.matches}
          onClose={onClose}
          onOpen={onOpen}
          text={panel.text}
        />
      );
    case "publish":
      return <PublishPanel {...common} row={row} />;
    case "reset":
      return <ResetPanel {...common} row={row} />;
    case "scheduled":
      return <ScheduledPanel {...common} runs={runs} />;
    default:
      return <RecordPanel {...common} extra={extra} foot={foot} row={row} />;
  }
}
