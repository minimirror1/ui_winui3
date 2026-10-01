import { SerialMonitorPage } from "./SerialMonitorPage";

/**
 * `/serial-monitor/window` — the same page without the app shell, for the detached
 * `WebviewWindow` the toolbar opens (port of `UI/Views/SerialMonitorWindow.xaml`, which also just
 * hosted `<views:SerialMonitorPage />`).
 *
 * The window keeps native decorations, so there is no custom titlebar here; `MicaBackdrop` and the
 * twelve `AppWindowTitleBar` colours the C# window set are not reproduced (see `app/README.md`).
 */
export default function SerialMonitorWindowRoute() {
  return (
    <div className="flex h-screen flex-col p-4">
      <SerialMonitorPage />
    </div>
  );
}
