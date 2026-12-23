import { create } from "zustand";
import { deviceMotionCtrl, deviceScan, deviceScanCancel, deviceStopAll } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { ScanLogPhase } from "@/ipc/ScanLogPhase";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";
import { isDashboardLocked, useDashboardLockStore } from "./dashboardLockStore";

/** `scanLog` is capped at this many entries (oldest dropped) — see `appendScanLog`. */
const SCAN_LOG_MAX = 1000;

/** One line of the scan dialog's log — `ScanDialog`'s `role="log"` renders these via `scanLogFormat.ts`. */
export interface ScanLogEntry {
  /** `Date.now()` when the line was appended. */
  at: number;
  /** `null` for scan-level lines (`started`/`completed`/`cancelled`/`failed`). */
  id: number | null;
  phase:
    | ScanLogPhase
    | "started"
    | "completed"
    | "cancelled"
    | "failed"
    | "retryFound"
    | "retryMissed";
  /**
   * Device name / error text / the `"{startId}-{endId}"` range for `started` / found count for
   * `completed` and `cancelled`; the retry attempt number (as a string) for `retryFound`/`retryMissed`; `""`
   * otherwise.
   */
  message: string;
  elapsedMs: number;
}

/** `"boot"` from the auto-connect hooks, `"manual"` from the dashboard's `장치 검색` button (the default). */
export type ScanTrigger = "boot" | "manual";

/** What the scan dialog's auto-close effect and the missing-device compare (Stage B) key off. */
export interface LastScan {
  /** Increments on every completion, success or failure — lets a subscriber detect "a new scan finished". */
  seq: number;
  startId: number;
  endId: number;
  trigger: ScanTrigger;
  completedAt: number;
  failed: boolean;
}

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
  /**
   * Frontend-only. `Date.now()` of the last *successful* answer per id (an applied status DTO with
   * `isConnected`, a scan reply, a recovered device, or `noteResponse` from the detail page's own
   * pings). Unlike `lastSeenAt`, failed polls never touch it, so the transport bar's "N초 전" keeps
   * climbing while a device is silent. Kept across scans — a past answer stays true.
   */
  lastResponseAt: Record<number, number>;
  isScanning: boolean;
  scanProgress: ScanProgressPayload | null;
  /** Cleared at the start of every `scan()`; `ScanDialog`'s log reads this. */
  scanLog: ScanLogEntry[];
  /**
   * `null` until the first `scan()` completes (success or failure) in this session. A cancelled
   * scan is not a completion: it leaves this (and so the missing-device compare) untouched.
   */
  lastScan: LastScan | null;
  /** `cancelScan` was called for the scan in flight; reset when the next scan starts or this one ends. */
  scanCancelRequested: boolean;
  /**
   * `ScanDialogViewModel.StartScanAsync` — sequential ping over the id range, replacing the grid on
   * completion. A cancelled scan (`cancelScan`) keeps the grid as it was — Rust likewise keeps
   * the roster — and only logs how many it had found so far.
   */
  scan: (startId: number, endId: number, trigger?: ScanTrigger) => Promise<void>;
  /** Asks the scan in flight to stop before its next ping (`device_scan_cancel`). No-op when idle. */
  cancelScan: () => Promise<void>;
  /** Applied by a `device://scan-progress` listener while `scan` is in flight. */
  applyScanProgress: (payload: ScanProgressPayload) => void;
  /** Appended by `device://scan-log` listener and by `scan()` itself for the scan-level lines. */
  appendScanLog: (entry: Omit<ScanLogEntry, "at">) => void;
  /**
   * `UpdateDeviceStatus` — a `device://status-changed` event from the Rust-side device-status
   * polling loop. A ping result for a device the grid does not currently show (e.g. a scan
   * replaced the grid after this poll was already in flight) is a no-op.
   */
  applyDeviceStatus: (device: DeviceDto) => void;
  /**
   * A device the missing-device retry (`lib/missingDevicesRetry.ts`) recovered — appended to
   * `devices`/`order` (sorted by id) and stamped in `lastSeenAt`. Unlike `applyDeviceStatus` this
   * *adds* an id the grid does not already show, since the whole point of the retry is to bring
   * back a device a scan missed.
   */
  addFoundDevice: (device: DeviceDto) => void;
  /** Stamps `lastResponseAt` for an answered DTO from any ping (grid or not); else a no-op. */
  noteResponse: (device: DeviceDto) => void;
  /** The motion file count a file listing just read, put on the grid's card; else a no-op. */
  noteMotionDataCount: (deviceId: number, motionDataCount: number) => void;
  /**
   * Dashboard card Play/Stop — the same MOTION_CTRL Play/Stop path
   * `deviceDetailStore.playMotion`/`stopMotion` use, with the re-pinged DTO merged back onto the
   * grid via `applyDeviceStatus` (a no-op if a later scan has already dropped this id).
   */
  playMotion: (deviceId: number) => Promise<void>;
  stopMotion: (deviceId: number) => Promise<void>;
  /**
   * Ids with a dashboard-card motion command (Play/Pause/Stop) in flight — the one guard the card's
   * buttons and the Space shortcut (`shell/useSpacePlayPause.ts`) share, so a double press sends once.
   */
  motionPending: Record<number, true>;
  /**
   * Runs `command` unless the dashboard cards are locked (`dashboardLockStore`) or one is already
   * pending for `deviceId` (then a no-op); rejections pass through.
   */
  withMotionPending: (deviceId: number, command: () => Promise<unknown>) => Promise<void>;
  /**
   * 전체 정지 — runs the shared Rust loop over roster order, continuing past failures.
   * A missing re-ping counts as failed; Rust broadcasts resulting device statuses to both UIs.
   * A receiver disconnect reports every current device as failed. Guarded against overlap:
   * another call while one is in flight is a no-op that resolves `null`.
   */
  stopAll: () => Promise<{ succeeded: number; failedIds: number[] } | null>;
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
    lastResponseAt: {},
    isScanning: false,
    scanProgress: null,
    scanLog: [],
    lastScan: null,
    scanCancelRequested: false,
    motionPending: {},

    applyScanProgress: (payload) => set({ scanProgress: payload }),

    appendScanLog: (entry) =>
      set((state) => ({
        scanLog: [...state.scanLog, { ...entry, at: Date.now() }].slice(-SCAN_LOG_MAX),
      })),

    applyDeviceStatus: (device) => {
      const previous = get().devices[device.id];
      if (!previous) {
        return;
      }
      // 집계 초기화 re-sends the status with zeroed counts: new figures, not a new ping.
      if (device.pingTotal === 0 && previous.pingTotal > 0) {
        set((state) => ({ devices: { ...state.devices, [device.id]: device } }));
        return;
      }
      set((state) => ({
        devices: { ...state.devices, [device.id]: device },
        lastSeenAt: { ...state.lastSeenAt, [device.id]: Date.now() },
      }));
      get().noteResponse(device);
    },

    addFoundDevice: (device) => {
      set((state) => ({
        devices: { ...state.devices, [device.id]: device },
        order: state.order.includes(device.id)
          ? state.order
          : [...state.order, device.id].sort((a, b) => a - b),
        lastSeenAt: { ...state.lastSeenAt, [device.id]: Date.now() },
      }));
      get().noteResponse(device);
    },

    noteResponse: (device) => {
      // A device held "connected" over missed PINGs has not answered.
      if (!device.isConnected || device.consecutivePingMisses > 0) return;
      set((state) => ({
        lastResponseAt: { ...state.lastResponseAt, [device.id]: Date.now() },
      }));
    },

    noteMotionDataCount: (deviceId, motionDataCount) =>
      set((state) => {
        const device = state.devices[deviceId];
        if (!device) return state;
        return { devices: { ...state.devices, [deviceId]: { ...device, motionDataCount } } };
      }),

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),

    withMotionPending: async (deviceId, command) => {
      // The authoritative dashboard lock: card buttons and Space both pass here. `stopAll` and
      // `deviceDetailStore` do not, so they stay usable while locked.
      if (isDashboardLocked()) {
        return;
      }
      if (get().motionPending[deviceId]) {
        return;
      }
      useDashboardLockStore.getState().touch();
      set((state) => ({ motionPending: { ...state.motionPending, [deviceId]: true } }));
      try {
        await command();
      } finally {
        set((state) => {
          const motionPending = { ...state.motionPending };
          delete motionPending[deviceId];
          return { motionPending };
        });
      }
    },

    stopAll: async () => {
      if (stopAllInFlight) {
        return null;
      }
      stopAllInFlight = true;
      try {
        const result = await deviceStopAll();
        return { succeeded: result.succeeded.length, failedIds: result.failed };
      } catch {
        return { succeeded: 0, failedIds: [...get().order] };
      } finally {
        stopAllInFlight = false;
      }
    },

    scan: async (startId, endId, trigger = "manual") => {
      if (get().isScanning) {
        return;
      }

      const total = Math.max(endId - startId + 1, 0);
      const startedAt = Date.now();
      set({
        isScanning: true,
        scanCancelRequested: false,
        scanProgress: { scanned: 0, total, progress: 0 },
        scanLog: [],
      });
      get().appendScanLog({
        id: null,
        phase: "started",
        message: `${startId}-${endId}`,
        elapsedMs: 0,
      });

      let failed = false;
      let cancelled = false;
      try {
        const result = await deviceScan(startId, endId);
        if (result.cancelled) {
          cancelled = true;
          get().appendScanLog({
            id: null,
            phase: "cancelled",
            message: String(result.devices.length),
            elapsedMs: Date.now() - startedAt,
          });
          return;
        }
        const found = result.devices;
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
        const lastResponseAt = { ...get().lastResponseAt };
        const now = Date.now();
        for (const device of found) {
          if (device.isConnected) lastResponseAt[device.id] = now;
        }
        set({ devices, order, lastSeenAt, lastResponseAt });
        get().appendScanLog({
          id: null,
          phase: "completed",
          message: String(found.length),
          elapsedMs: Date.now() - startedAt,
        });
      } catch (err) {
        failed = true;
        get().appendScanLog({
          id: null,
          phase: "failed",
          message: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - startedAt,
        });
        throw err;
      } finally {
        set((state) => ({
          isScanning: false,
          scanCancelRequested: false,
          lastScan: cancelled
            ? state.lastScan
            : {
                seq: (state.lastScan?.seq ?? 0) + 1,
                startId,
                endId,
                trigger,
                completedAt: Date.now(),
                failed,
              },
        }));
      }
    },

    cancelScan: async () => {
      if (!get().isScanning || get().scanCancelRequested) {
        return;
      }
      set({ scanCancelRequested: true });
      try {
        // `false` means the scan already ended; its own result settles the store either way.
        await deviceScanCancel();
      } catch {
        // No Tauri backend (tests / web preview) — the scan's own result still settles the store.
      }
    },
  };
});
