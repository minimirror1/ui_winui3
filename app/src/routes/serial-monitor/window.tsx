import { ShortcutsOverlay } from "@/shell/ShortcutsOverlay";
import { SerialMonitorPage } from "./SerialMonitorPage";

const SERIAL_WINDOW_GROUPS = ["serialMonitor"] as const;

/**
 * `/serial-monitor/window` — the same page without the app shell, for the detached
 * `WebviewWindow` the toolbar opens (port of `UI/Views/SerialMonitorWindow.xaml`, which also just
 * hosted `<views:SerialMonitorPage />`).
 *
 * The window keeps native decorations, so there is no custom titlebar here; `MicaBackdrop` and the
 * twelve `AppWindowTitleBar` colours the C# window set are not reproduced (see `app/README.md`).
 *
 * `?` opens the shortcut overlay here too, listing only the serial-monitor group: F1 help, Esc stop
 * all and Space play/pause are `AppShell`/dashboard hotkeys and do nothing in this window.
 */
export default function SerialMonitorWindowRoute() {
  return (
    <div className="flex h-screen flex-col p-4">
      <SerialMonitorPage />
      <ShortcutsOverlay groups={SERIAL_WINDOW_GROUPS} />
    </div>
  );
}
