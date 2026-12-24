import { useEffect } from "react";
import { SERIAL_CONNECTION_CHANGED_EVENT, SERIAL_LINK_LOST_EVENT } from "@/ipc/events";
import { serialPortPathExists } from "@/ipc/serial";
import { getAppSettings } from "@/ipc/settings";
import { resolveAutoConnectPort } from "@/lib/autoConnect";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";

/** The wait before each attempt; the last one repeats. */
const DELAYS_MS = [5_000, 10_000, 30_000, 60_000];

let stopCurrent: (() => void) | null = null;

export function stopAutoReconnect() {
  stopCurrent?.();
  stopCurrent = null;
}

/**
 * Keeps trying the last-used port until it connects. It gives up when the user (or anything else)
 * connects or disconnects, when auto-connect is off or virtual mode is on, and in safe mode.
 * `connect()` is only called for a port that is there, so an unplugged one adds nothing to the
 * operation history. Starting again restarts the backoff.
 */
export function startAutoReconnect() {
  stopAutoReconnect();

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  // `calling` covers the store update our own connect() makes synchronously, `connecting` its
  // whole run — any other change to these is someone else's.
  let calling = false;
  let connecting = false;

  const unsubscribe = useConnectionStore.subscribe((state, previous) => {
    const otherConnect = !calling && state.lastConnect !== previous.lastConnect;
    const userDisconnect = state.userDisconnect && !previous.userDisconnect;
    const connectedElsewhere = !connecting && state.status.connected;
    if (otherConnect || userDisconnect || connectedElsewhere) {
      stop();
    }
  });

  function stop() {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
  }

  function schedule() {
    const delay = DELAYS_MS[Math.min(attempts++, DELAYS_MS.length - 1)];
    timer = setTimeout(() => void attempt(), delay);
  }

  async function attempt() {
    const settings = await getAppSettings().catch(() => null);
    if (stopped) {
      return;
    }
    if (!settings) {
      schedule();
      return;
    }
    if (
      !settings.isLastPortAutoConnectEnabled ||
      settings.isVirtualModeEnabled ||
      !settings.lastComPort.trim() ||
      useConnectionStore.getState().status.connected
    ) {
      stop();
      return;
    }

    const availablePorts = await useConnectionStore.getState().refreshPorts();
    const customPathExists = await serialPortPathExists(settings.lastComPort).catch(() => false);
    if (stopped) {
      return;
    }
    const resolved = resolveAutoConnectPort({
      autoConnectEnabled: settings.isLastPortAutoConnectEnabled,
      virtualMode: settings.isVirtualModeEnabled,
      lastComPort: settings.lastComPort,
      lastLinkKind: settings.lastLinkKind,
      availablePorts,
      customPathExists,
    });
    if (!resolved) {
      schedule();
      return;
    }

    calling = true;
    connecting = true;
    const pending = useConnectionStore
      .getState()
      .connect(resolved.port, settings.lastBaudRate || 115_200, false, resolved.linkKind);
    calling = false;
    const status = await pending;
    connecting = false;
    if (stopped) {
      return;
    }
    if (!status?.connected) {
      // Safe mode refuses every port until the app restarts.
      if (useConnectionStore.getState().error?.key === "MessageCode_serial.safeMode") {
        stop();
      } else {
        schedule();
      }
      return;
    }

    stop();
    if (useDeviceStore.getState().order.length === 0) {
      // A failed scan is already in the scan log.
      await useDeviceStore
        .getState()
        .scan(settings.scanStartId, settings.scanEndId, "boot")
        .catch(() => undefined);
    }
  }

  stopCurrent = stop;
  schedule();
}

/**
 * Restarts the connection after an unexpected link loss. `useLastPortAutoConnect` hands the same
 * retry a boot that could not connect. Installed once from `App.tsx`.
 */
export function useAutoReconnect() {
  // Any connection change from Rust ends a pending retry — the LAN web's 연결 끊기 only sends this
  // one. A link loss sends it too, just before `link-lost`, which then starts over.
  useTauriEvent(SERIAL_CONNECTION_CHANGED_EVENT, stopAutoReconnect);
  useTauriEvent(SERIAL_LINK_LOST_EVENT, startAutoReconnect);
  useEffect(() => stopAutoReconnect, []);
}
