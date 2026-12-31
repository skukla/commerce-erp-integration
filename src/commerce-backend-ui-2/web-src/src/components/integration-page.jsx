/* global document */
import { ProgressCircle } from "@react-spectrum/s2/ProgressCircle";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ActivityTab } from "#web/components/activity-tab.jsx";
import { Alert } from "#web/components/controls.jsx";
import { DataMapTab } from "#web/components/data-map-tab.jsx";
import { OverviewTab } from "#web/components/overview-tab.jsx";
import { PageFrame } from "#web/components/page-frame.jsx";
import { PanelContent } from "#web/components/panel-content.jsx";
import { SettingsTab } from "#web/components/settings-tab.jsx";
import { needsAttention } from "#web/history-view.js";
import { erpColors, listedErps } from "#web/overview-view.js";
import { ago } from "#web/time-view.js";

const TICK_MS = 30 * 1000;

export function PageLoading() {
  return (
    <div className="page-loading">
      <ProgressCircle aria-label="Loading the integration" isIndeterminate />
    </div>
  );
}

function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const SILENT = () => undefined;

function usePageData(api, initial, onError) {
  const [data, setData] = useState(() => ({
    ...initial,
    loadedAt: new Date(),
  }));
  const [busy, setBusy] = useState(false);
  const readActivity = useCallback(
    async (report = onError) => {
      try {
        const [history, scheduled] = await Promise.all([
          api.history(false),
          api.scheduled(),
        ]);
        setData((current) => ({
          ...current,
          history: history.entries ?? [],
          runs: scheduled.scheduled ?? [],
        }));
      } catch (e) {
        report(`Activity could not be read: ${e.message}`);
      }
    },
    [api, onError],
  );
  const readAll = useCallback(
    async (report) => {
      const status = await api.status();
      setData((current) => ({ ...current, loadedAt: new Date(), status }));
      await readActivity(report);
    },
    [api, readActivity],
  );
  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      await readAll(onError);
    } catch (e) {
      onError(`The integration could not be read: ${e.message}`);
    }
    setBusy(false);
  }, [onError, readAll]);
  useEffect(() => {
    const quietly = () => {
      if (document.visibilityState === "visible") {
        readAll(SILENT).catch(SILENT);
      }
    };
    document.addEventListener("visibilitychange", quietly);
    return () => document.removeEventListener("visibilitychange", quietly);
  }, [readAll]);
  return { ...data, busy, readActivity, refresh };
}

export function IntegrationPage({
  api,
  initial,
  initialError = null,
  initialTab = "overview",
}) {
  const now = useNow();
  const [tab, setTab] = useState(initialTab);
  const [panel, setPanel] = useState(null);
  const [error, setError] = useState(initialError);
  const data = usePageData(api, initial, setError);
  const [settingsPage, setSettingsPage] = useState(initial.settingsPage);
  const erpInfo = useMemo(() => {
    const erps = listedErps(data.status);
    return { colors: erpColors(erps), erps, several: erps.length > 1 };
  }, [data.status]);

  const choose = useCallback((tabId) => setTab(tabId), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const dismiss = useCallback(() => setError(null), []);

  const attention = needsAttention(data.history, {
    erps: erpInfo.erps,
    now,
  }).length;
  const frame = useCallback(
    (actions, children) => (
      <PageFrame
        actions={actions}
        attention={attention}
        erpInfo={erpInfo}
        notice={
          error && (
            <Alert onDismiss={dismiss} title="Something went wrong">
              {error}
            </Alert>
          )
        }
        onTab={choose}
        tab={tab}>
        {children}
      </PageFrame>
    ),
    [attention, choose, dismiss, erpInfo, error, tab],
  );
  const refresh = {
    busy: data.busy,
    onRefresh: data.refresh,
    updated: ago(data.loadedAt.toISOString(), now),
  };
  const shared = { api, erpInfo, now, onError: setError, onOpen: setPanel };
  let body;
  if (tab === "settings") {
    body = (
      <SettingsTab
        api={api}
        erpInfo={erpInfo}
        frame={frame}
        initialPage={settingsPage}
        onError={setError}
        onSavedDefault={setSettingsPage}
        refresh={refresh}
        scopes={settingsPage.scopes}
        scopesNote={settingsPage.scopesNote ?? null}
      />
    );
  } else if (tab === "activity") {
    body = frame(
      null,
      <ActivityTab {...shared} history={data.history} refresh={refresh} />,
    );
  } else if (tab === "data-map") {
    body = frame(
      null,
      <DataMapTab
        {...shared}
        history={data.history}
        refresh={refresh}
        scopes={settingsPage.scopes}
      />,
    );
  } else {
    body = frame(
      null,
      <OverviewTab
        {...shared}
        history={data.history}
        onChanged={data.readActivity}
        onShow={choose}
        refresh={refresh}
        runs={data.runs}
      />,
    );
  }
  return (
    <>
      {body}
      {panel && (
        <PanelContent
          {...shared}
          onChanged={data.readActivity}
          onClose={closePanel}
          panel={panel}
          runs={data.runs}
        />
      )}
    </>
  );
}
