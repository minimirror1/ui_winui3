import { create } from "zustand";
import { deviceMotionCtrl, deviceScan } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";

interface DeviceState {
  /** Dashboard card grid — replaced wholesale by `scan`, as `DashboardViewModel.ReplaceDashboardDevices` did. */
  devices: Record<number, DeviceDto>;
  /** Card display order, `devices`' keys in the order the scan returned them. */
  order: number[];
  /**
   * Frontend-only — not on `DeviceDto`, never sent by Rust. `Date.now()` of the last
   * `device://status-changed` event applied for each id still on the grid; `DeviceCard` reads it
   * to render "마지막 응답 n초 전" while `isConnected` is false.
   */
  lastSeenAt: Record<number, number>;
  isScanning: boolean;
  scanProgress: ScanProgressPayload | null;
  /** `ScanDialogViewModel.StartScanAsync` — sequential ping over the id range, replacing the grid on completion. */
  scan: (startId: number, endId: number) => Promise<void>;
  /** Applied by a `device://scan-progress` listener while `scan` is in flight. */
  applyScanProgress: (payload: ScanProgressPayload) => void;
  /**
   * `UpdateDeviceStatus` — a `device://status-changed` event from the Rust-side device-status
   * polling loop. A ping result for a device the grid does not currently show (e.g. a scan
   * replaced the grid after this poll was already in flight) is a no-op.
   */
  applyDeviceStatus: (device: DeviceDto) => void;
  /**
   * Dashboard card Play/Stop — the same MOTION_CTRL Play/Stop path
   * `deviceDetailStore.playMotion`/`stopMotion` use, with the re-pinged DTO merged back onto the
   * grid via `applyDeviceStatus` (a no-op if a later scan has already dropped this id).
   */
  playMotion: (deviceId: number) => Promise<void>;
  stopMotion: (deviceId: number) => Promise<void>;
  /**
   * 전체 정지 — sequentially calls `device_motion_ctrl` Stop for every id in `order`, continuing
   * past a rejected call so one unreachable device does not block the rest. Calls
   * `deviceMotionCtrl` directly rather than `stopMotion`, which swallows IPC errors and so could
   * not report which ids failed. A successful DTO is merged via `applyDeviceStatus`, same as
   * `stopMotion`. Guarded against overlap by a closure flag (not store state) — a call while one
   * is already in flight is a no-op that reports zero.
   */
  stopAll: () => Promise<{ succeeded: number; failedIds: number[] }>;
}

export const useDeviceStore = create<DeviceState>((set, get) => {
  const applyMotion = async (deviceId: number, action: "Play" | "Stop") => {
    try {
      const device = await deviceMotionCtrl(deviceId, action);
      if (device) get().applyDeviceStatus(device);
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — the next status poll reconciles reality.
    }
  };

  let stopAllInFlight = false;

  return {
    devices: {},
    order: [],
    lastSeenAt: {},
    isScanning: false,
    scanProgress: null,

    applyScanProgress: (payload) => set({ scanProgress: payload }),

    applyDeviceStatus: (device) => {
      if (!(device.id in get().devices)) {
        return;
      }
      set((state) => ({
        devices: { ...state.devices, [device.id]: device },
        lastSeenAt: { ...state.lastSeenAt, [device.id]: Date.now() },
      }));
    },

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),

    stopAll: async () => {
      if (stopAllInFlight) {
        return { succeeded: 0, failedIds: [] };
      }
      stopAllInFlight = true;
      try {
        let succeeded = 0;
        const failedIds: number[] = [];
        for (const id of get().order) {
          try {
            const device = await deviceMotionCtrl(id, "Stop");
            if (device) get().applyDeviceStatus(device);
            succeeded += 1;
          } catch {
            failedIds.push(id);
          }
        }
        return { succeeded, failedIds };
      } finally {
        stopAllInFlight = false;
      }
    },

    scan: async (startId, endId) => {
      if (get().isScanning) {
        return;
      }

      const total = Math.max(endId - startId + 1, 0);
      set({ isScanning: true, scanProgress: { scanned: 0, total, progress: 0 } });

      try {
        const found = await deviceScan(startId, endId);
        const devices: Record<number, DeviceDto> = {};
        const order: number[] = [];
        for (const device of found) {
          devices[device.id] = device;
          order.push(device.id);
        }
        // Prune lastSeenAt to the ids the new grid still shows — an id a stale poll might still
        // be in flight for, but that this scan no longer found, should not keep a last-seen time.
        const previousLastSeenAt = get().lastSeenAt;
        const lastSeenAt: Record<number, number> = {};
        for (const id of order) {
          if (id in previousLastSeenAt) {
            lastSeenAt[id] = previousLastSeenAt[id];
          }
        }
        set({ devices, order, lastSeenAt });
      } finally {
        set({ isScanning: false });
      }
    },
  };
});
