import { create } from "zustand";
import {
  deviceGetMotorState,
  deviceGetMotors,
  deviceMotionCtrl,
  devicePing,
  type MotionAction,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { MotorDto } from "@/ipc/MotorDto";

interface DeviceDetailState {
  device: DeviceDto | null;
  motors: MotorDto[];
  isLoading: boolean;
  loadError: string;
  motorsStatusMessage: string;
  /** `IsMotorPollingEnabled` — the grid's polling toggle. */
  isMotorPollingEnabled: boolean;
  /** `MotorPollingIntervalMs`, default `1000` as in the view model. */
  motorPollingIntervalMs: number;

  /** `PingDeviceAsync` for the detail page — the dashboard's `DeviceDto` lacks the motor/address
   *  fields this page needs, so the page re-pings rather than reusing the dashboard's copy. */
  loadDevice: (deviceId: number) => Promise<void>;
  reset: () => void;
  setMotorPollingEnabled: (enabled: boolean) => void;
  setMotorPollingIntervalMs: (ms: number) => void;
  /** `LoadMotorsForDeviceAsync` — GET_MOTORS, the full snapshot. */
  fetchMotors: (deviceId: number) => Promise<void>;
  /** `RefreshMotorStateForDeviceAsync` — GET_MOTOR_STATE, merged onto the current motors. */
  pollMotorState: (deviceId: number) => Promise<void>;
  /** `RefreshMotorsAsync` — the manual "Refresh" button: both of the above in sequence. */
  refreshMotors: (deviceId: number) => Promise<void>;
  playMotion: (deviceId: number) => Promise<void>;
  stopMotion: (deviceId: number) => Promise<void>;
  pauseMotion: (deviceId: number) => Promise<void>;
  repeatPlayMotion: (deviceId: number) => Promise<void>;
  seekMotion: (deviceId: number, seconds: number) => Promise<void>;
}

const INITIAL_STATE = {
  device: null as DeviceDto | null,
  motors: [] as MotorDto[],
  isLoading: false,
  loadError: "",
  motorsStatusMessage: "",
  isMotorPollingEnabled: false,
  motorPollingIntervalMs: 1000,
};

export const useDeviceDetailStore = create<DeviceDetailState>((set, get) => {
  /** `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
   *  `SeekMotionAsync` — all fire-and-mostly-forget, matching the view model's blanket catch. */
  const applyMotion = async (deviceId: number, action: MotionAction, timeSeconds?: number) => {
    try {
      const device = await deviceMotionCtrl(deviceId, action, timeSeconds);
      if (device) set({ device });
    } catch {
      // No Tauri backend, or the device stopped answering — nothing to show for a single
      // fire-and-forget command; the next status refresh will reflect reality.
    }
  };

  return {
    ...INITIAL_STATE,

    reset: () => set({ ...INITIAL_STATE }),

    loadDevice: async (deviceId) => {
      set({ isLoading: true, loadError: "" });
      try {
        const device = await devicePing(deviceId);
        set({
          device,
          isLoading: false,
          loadError: device ? "" : "Device not found",
        });
      } catch (err) {
        set({
          isLoading: false,
          loadError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    setMotorPollingEnabled: (enabled) => set({ isMotorPollingEnabled: enabled }),

    // `OnMotorPollingIntervalMsChanged`'s lower clamp; the combo box never offers anything below
    // 250, so this only guards a hand-built call (e.g. from a test).
    setMotorPollingIntervalMs: (ms) => set({ motorPollingIntervalMs: Math.max(ms, 100) }),

    fetchMotors: async (deviceId) => {
      try {
        const motors = await deviceGetMotors(deviceId);
        set({
          motors,
          motorsStatusMessage:
            motors.length === 0 ? "No motors found." : `Loaded ${motors.length} motors.`,
        });
      } catch (err) {
        set({ motorsStatusMessage: err instanceof Error ? err.message : String(err) });
      }
    },

    pollMotorState: async (deviceId) => {
      try {
        const motors = await deviceGetMotorState(deviceId, get().motors);
        set({ motors });
      } catch {
        // Polling ticks stay silent on failure, matching `updateStatusMessage: false`.
      }
    },

    refreshMotors: async (deviceId) => {
      await get().fetchMotors(deviceId);
      await get().pollMotorState(deviceId);
    },

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),
    pauseMotion: (deviceId) => applyMotion(deviceId, "Pause"),
    repeatPlayMotion: (deviceId) => applyMotion(deviceId, "RepeatPlay"),
    seekMotion: (deviceId, seconds) => applyMotion(deviceId, "Seek", seconds),
  };
});
