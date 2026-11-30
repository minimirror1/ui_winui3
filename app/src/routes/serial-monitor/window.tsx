import { Toaster } from "@/components/Toaster";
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
 *
 * Toasts dock under the page here too (t19-c18b), the same in-flow strip as the shell's.
 */
export default function SerialMonitorWindowRoute() {
  return (
    <div className="flex h-screen flex-col">
      <div className="flex min-h-0 flex-1 flex-col p-4">
        <SerialMonitorPage />
      </div>
      <Toaster />
      <ShortcutsOverlay groups={SERIAL_WINDOW_GROUPS} />
    </div>
  );
}
