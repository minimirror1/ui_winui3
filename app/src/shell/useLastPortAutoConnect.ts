import { useEffect, useRef } from "react";
import { serialPortPathExists } from "@/ipc/serial";
import { getAppSettings } from "@/ipc/settings";
import { resolveAutoConnectPort } from "@/lib/autoConnect";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { startAutoReconnect } from "./useAutoReconnect";

/**
 * Port of `SettingsViewModel`'s boot sequence (~304, 486-546): once settings load, auto-connect
 * to the last-used port when the toggle allows it, then run the configured-range scan — mirroring
 * `StartLastPortAutoConnectIfEnabled()` -> `ConnectIfDisconnectedCoreAsync(autoScanAfterConnect:
 * true)` -> `_dashboardViewModel.ScanConfiguredRangeAsync(ScanStartId, ScanEndId)`. The manual
 * Connect button (`ConnectionSection`/`ConnectionPanel`) never scans after connecting — only
 * this boot path does, same as WinUI's `autoScanAfterConnect: false` on the manual command.
 *
 * Runs once per app session: no Tauri backend, a disabled toggle, virtual mode, or a last port
 * that is neither currently enumerated nor an existing custom device path (`/dev/...`,
 * `/tmp/...` — a symlink to a pty never shows up in `availablePorts`) all leave this silent, same
 * spirit as `useBackendApiKeyBoot`. A missing port or a connect failure hands over to
 * `useAutoReconnect`'s retry, which drops itself if the toggle or virtual mode was the reason.
 */
export function useLastPortAutoConnect() {
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;

    void (async () => {
      const settings = await getAppSettings().catch(() => null);
      if (!settings) {
        return;
      }

      const availablePorts = await useConnectionStore.getState().refreshPorts();
      const customPathExists = await serialPortPathExists(settings.lastComPort).catch(
        () => false,
      );

      const resolved = resolveAutoConnectPort({
        autoConnectEnabled: settings.isLastPortAutoConnectEnabled,
        virtualMode: settings.isVirtualModeEnabled,
        lastComPort: settings.lastComPort,
        lastLinkKind: settings.lastLinkKind,
        availablePorts,
        customPathExists,
      });

      if (!resolved) {
        startAutoReconnect();
        return;
      }

      const status = await useConnectionStore
        .getState()
        .connect(resolved.port, settings.lastBaudRate || 115_200, false, resolved.linkKind);

      if (!status?.connected) {
        startAutoReconnect();
        return;
      }

      await useDeviceStore.getState().scan(settings.scanStartId, settings.scanEndId, "boot");
    })();
  }, []);
}
