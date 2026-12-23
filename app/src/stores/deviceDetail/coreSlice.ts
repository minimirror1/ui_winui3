import { devicePing } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { detailMessage as message, type DetailMessage } from "@/lib/detailMessage";
import { useDeviceStore } from "@/stores/deviceStore";
import { FILES_INITIAL } from "./filesSlice";
import { capture, nextGeneration, toMessage } from "./helpers";
import { MOTION_INITIAL } from "./motionSlice";
import { POWER_INITIAL } from "./powerSlice";
import type { CoreSlice, DeviceDetailSlice } from "./types";

export const CORE_INITIAL = {
  device: null as DeviceDto | null,
  isLoading: false,
  deviceLoadError: null as DetailMessage | null,
};

/** Every slice's starting values — what a fresh store holds and what `reset()` restores. */
export const INITIAL_STATE = {
  ...CORE_INITIAL,
  ...MOTION_INITIAL,
  ...FILES_INITIAL,
  ...POWER_INITIAL,
};

export const createCoreSlice: DeviceDetailSlice<CoreSlice> = (set) => ({
  ...CORE_INITIAL,

  // Leaving a device resets all slices at once and moves the generation, so replies still in
  // flight for the previous device are dropped by their own `isCurrent()` checks.
  reset: () => {
    nextGeneration();
    set({ ...INITIAL_STATE });
  },

  loadDevice: async (deviceId) => {
    const isCurrent = capture();
    set({ isLoading: true, deviceLoadError: null });
    try {
      const device = await devicePing(deviceId);
      // A real answer even if the user has since left this device — the transport bar's age reads it.
      if (device) useDeviceStore.getState().noteResponse(device);
      if (!isCurrent()) return;
      set({
        device,
        isLoading: false,
        deviceLoadError: device ? null : message("DeviceDetail_Device_NotFound"),
      });
    } catch (err) {
      if (!isCurrent()) return;
      set({
        isLoading: false,
        deviceLoadError: message("DeviceDetail_Device_LoadFailed", undefined, toMessage(err)),
      });
    }
  },

  // Returning the same state object tells zustand nothing changed, so nothing re-renders.
  applyLiveStatus: (live) =>
    set((state) => {
      const current = state.device;
      if (current?.id !== live.id) return state;
      // As `Device::apply_status_from` in Rust, which keeps `motion_data_count`; a count read
      // elsewhere (a phone's listing) fills in one not yet known here.
      const motionDataCount = current.motionDataCount ?? live.motionDataCount;
      const device: DeviceDto = { ...live, motionDataCount };
      const changed = (Object.keys(device) as (keyof DeviceDto)[]).some(
        (key) => device[key] !== current[key],
      );
      return changed ? { device } : state;
    }),
});
