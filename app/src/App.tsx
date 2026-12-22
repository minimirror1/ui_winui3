import { useEffect } from "react";
import { HashRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./shell/AppShell";
import { LegacyImportDialog } from "./shell/LegacyImportDialog";
import { useApplyTheme } from "./shell/useApplyTheme";
import { useAutoReconnect } from "./shell/useAutoReconnect";
import { useBackendApiKeyBoot } from "./shell/useBackendApiKeyBoot";
import { useBackendServices } from "./shell/useBackendServices";
import { useBootLanguage } from "./shell/useBootLanguage";
import { useLanWebEvents } from "./shell/useLanWebEvents";
import { useConnectionEvents } from "./shell/useConnectionEvents";
import { useFrontendReady } from "./shell/useFrontendReady";
import { useGlobalErrorHooks } from "./shell/useGlobalErrorHooks";
import { useLastPortAutoConnect } from "./shell/useLastPortAutoConnect";
import { useStartupNotices } from "./shell/useStartupNotices";
import { useUpdaterEvents } from "./shell/useUpdaterEvents";
import { useThemeStore } from "./stores/themeStore";
import { getFirstTopicId } from "./manual";
import { useManualLang } from "./manual/useManualLang";
import { ApiKeyPromptDialog } from "./routes/backend-settings/ApiKeyPromptDialog";
import DashboardRoute from "./routes/dashboard";
import DeviceDetailRoute from "./routes/device-detail";
import SetupRoute from "./routes/setup";
import DiagnosticsRoute from "./routes/diagnostics";
import SerialMonitorWindowRoute from "./routes/serial-monitor/window";
import ReleaseNotesRoute from "./routes/release-notes";
import ManualTopicPage from "./routes/manual/ManualTopicPage";
import ManualIndexPage from "./routes/manual/ManualIndexPage";

/** Preserves `location.state` across a redirect — the rail dot's `autoRun` must survive the hop
 * from a pre-A1 path (e.g. `/settings/backend`) to its `/setup/...`/`/diagnostics/...` home. */
function RedirectWithState({ to }: { to: string }) {
  const { state } = useLocation();
  return <Navigate to={to} replace state={state} />;
}

/** `/manual` has no topic of its own — redirects to the first topic in the current manifest. */
function ManualHome() {
  const lang = useManualLang();
  return <Navigate to={`/manual/${getFirstTopicId(lang) ?? ""}`} replace />;
}

export default function App() {
  useApplyTheme();
  useBootLanguage();
  useGlobalErrorHooks();
  useConnectionEvents();
  useAutoReconnect();
  useLanWebEvents();
  const { promptOpen, checked: apiKeyChecked, dismiss } = useBackendApiKeyBoot();
  useBackendServices();
  useLastPortAutoConnect();
  useUpdaterEvents();
  useFrontendReady();
  useStartupNotices();

  useEffect(() => {
    void useThemeStore.getState().hydrate();
  }, []);

  return (
    <>
      <HashRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardRoute />} />
            <Route path="/devices/:deviceId" element={<DeviceDetailRoute />} />
            <Route path="/setup" element={<Navigate to="/setup/connection" replace />} />
            <Route path="/setup/:section" element={<SetupRoute />} />
            <Route path="/setup/server/connect" element={<SetupRoute />} />
            <Route path="/diagnostics" element={<Navigate to="/diagnostics/status" replace />} />
            <Route path="/diagnostics/:section" element={<DiagnosticsRoute />} />
            <Route path="/release-notes" element={<ReleaseNotesRoute />} />
            <Route path="/manual" element={<ManualHome />} />
            <Route path="/manual/:topicId" element={<ManualTopicPage />} />
            <Route path="/manual-index" element={<ManualIndexPage />} />
            {/* State-preserving redirects from pre-A1 paths, so e.g. the rail dot's autoRun
                state survives the hop to its new home. */}
            <Route path="/settings" element={<RedirectWithState to="/setup/connection" />} />
            <Route path="/settings/backend" element={<RedirectWithState to="/setup/server" />} />
            <Route path="/operating-hours" element={<RedirectWithState to="/setup/hours" />} />
            <Route path="/serial-monitor" element={<RedirectWithState to="/diagnostics/serial" />} />
            <Route path="/server-monitor" element={<RedirectWithState to="/diagnostics/server" />} />
            {/* A hash no route matches (a stray `<a href="#...">`) would otherwise render nothing. */}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
          {/* Outside <AppShell/>: the detached monitor window is the page alone, no sidebar. */}
          <Route path="/serial-monitor/window" element={<SerialMonitorWindowRoute />} />
        </Routes>
      </HashRouter>
      <ApiKeyPromptDialog open={promptOpen} onClose={dismiss} />
      {/* After the boot API-key prompt is decided, never on top of it. */}
      <LegacyImportDialog enabled={apiKeyChecked && !promptOpen} />
    </>
  );
}
