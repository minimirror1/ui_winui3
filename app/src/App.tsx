import { useEffect } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "./components/Toaster";
import { AppShell } from "./shell/AppShell";
import { useApplyTheme } from "./shell/useApplyTheme";
import { useBackendApiKeyBoot } from "./shell/useBackendApiKeyBoot";
import { useBackendServices } from "./shell/useBackendServices";
import { useBootLanguage } from "./shell/useBootLanguage";
import { useConnectionEvents } from "./shell/useConnectionEvents";
import { useGlobalErrorHooks } from "./shell/useGlobalErrorHooks";
import { useLastPortAutoConnect } from "./shell/useLastPortAutoConnect";
import { useThemeStore } from "./stores/themeStore";
import { ApiKeyPromptDialog } from "./routes/backend-settings/ApiKeyPromptDialog";
import DashboardRoute from "./routes/dashboard";
import DeviceDetailRoute from "./routes/device-detail";
import SettingsRoute from "./routes/settings";
import BackendSettingsRoute from "./routes/backend-settings";
import ServerMonitorRoute from "./routes/server-monitor";
import OperatingHoursRoute from "./routes/operating-hours";
import SerialMonitorRoute from "./routes/serial-monitor";
import SerialMonitorWindowRoute from "./routes/serial-monitor/window";
import ReleaseNotesRoute from "./routes/release-notes";

export default function App() {
  useApplyTheme();
  useBootLanguage();
  useGlobalErrorHooks();
  useConnectionEvents();
  const { promptOpen, dismiss } = useBackendApiKeyBoot();
  useBackendServices();
  useLastPortAutoConnect();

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
            <Route path="/settings" element={<SettingsRoute />} />
            <Route path="/settings/backend" element={<BackendSettingsRoute />} />
            <Route path="/server-monitor" element={<ServerMonitorRoute />} />
            <Route path="/operating-hours" element={<OperatingHoursRoute />} />
            <Route path="/serial-monitor" element={<SerialMonitorRoute />} />
            <Route path="/release-notes" element={<ReleaseNotesRoute />} />
          </Route>
          {/* Outside <AppShell/>: the detached monitor window is the page alone, no sidebar. */}
          <Route path="/serial-monitor/window" element={<SerialMonitorWindowRoute />} />
        </Routes>
      </HashRouter>
      <ApiKeyPromptDialog open={promptOpen} onClose={dismiss} />
      <Toaster />
    </>
  );
}
