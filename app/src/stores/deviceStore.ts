import { create } from "zustand";
import { deviceScan } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { ScanProgressPayload } from "@/ipc/ScanProgressPayload";

interface DeviceState {
  /** Dashboard card grid — replaced wholesale by `scan`, as `DashboardViewModel.ReplaceDashboardDevices` did. */
  devices: Record<number, DeviceDto>;
  /** Card display order, `devices`' keys in the order the scan returned them. */
  order: number[];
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
}

export const useDeviceStore = create<DeviceState>((set, get) => ({
  devices: {},
  order: [],
  isScanning: false,
  scanProgress: null,

  applyScanProgress: (payload) => set({ scanProgress: payload }),

  applyDeviceStatus: (device) => {
    if (!(device.id in get().devices)) {
      return;
    }
    set((state) => ({ devices: { ...state.devices, [device.id]: device } }));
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
      set({ devices, order });
    } finally {
      set({ isScanning: false });
    }
  },
}));
