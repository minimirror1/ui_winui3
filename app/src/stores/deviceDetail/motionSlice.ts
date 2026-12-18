import {
  deviceGetMotorState,
  deviceGetMotors,
  deviceMotionCtrl,
  deviceMoveMotor,
  type MotionAction,
} from "@/ipc/device";
import type { MotorDto } from "@/ipc/MotorDto";
import { detailMessage as message, type DetailMessage } from "@/lib/detailMessage";
import { formatPositionDisplay, rawToAngle } from "@/lib/motor";
import { useDeviceStore } from "@/stores/deviceStore";
import { capture, toMessage } from "./helpers";
import type { DeviceDetailSlice, MotionSlice } from "./types";

export const MOTION_INITIAL = {
  motors: [] as MotorDto[],
  motorsLoadError: null as DetailMessage | null,
  motorsStatusMessage: null as DetailMessage | null,
  isMotorPollingEnabled: false,
  motorPollingIntervalMs: 1000,
};

export const createMotionSlice: DeviceDetailSlice<MotionSlice> = (set, get) => {
  /** `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
   *  `SeekMotionAsync` — all fire-and-mostly-forget, matching the view model's blanket catch. */
  const applyMotion = async (deviceId: number, action: MotionAction, timeSeconds?: number) => {
    const isCurrent = capture();
    try {
      const device = await deviceMotionCtrl(deviceId, action, timeSeconds);
      if (device) useDeviceStore.getState().noteResponse(device);
      if (device && isCurrent()) set({ device });
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the fire-and-forget command
      // from becoming an unhandled rejection; the next status refresh will reflect reality.
    }
  };

  return {
    ...MOTION_INITIAL,

    setMotorPollingEnabled: (enabled) => set({ isMotorPollingEnabled: enabled }),

    // `OnMotorPollingIntervalMsChanged`'s lower clamp; the combo box never offers anything below
    // 250, so this only guards a hand-built call (e.g. from a test).
    setMotorPollingIntervalMs: (ms) => set({ motorPollingIntervalMs: Math.max(ms, 100) }),

    fetchMotors: async (deviceId) => {
      const isCurrent = capture();
      try {
        const motors = await deviceGetMotors(deviceId);
        if (!isCurrent()) return;
        set({
          motors,
          motorsStatusMessage:
            motors.length === 0
              ? message("DeviceDetail_Motors_Empty")
              : message("DeviceDetail_Motors_Loaded", { count: motors.length }),
          motorsLoadError: null,
        });
      } catch (err) {
        if (!isCurrent()) return;
        const failure = message("DeviceDetail_Motors_LoadFailed", undefined, toMessage(err));
        set({ motorsStatusMessage: failure, motorsLoadError: failure });
      }
    },

    pollMotorState: async (deviceId) => {
      const isCurrent = capture();
      try {
        const motors = await deviceGetMotorState(deviceId, get().motors);
        if (isCurrent()) set({ motors });
      } catch {
        // Polling ticks stay silent on failure, matching `updateStatusMessage: false`.
      }
    },

    refreshMotors: async (deviceId) => {
      // `RefreshMotorsAsync` clears `LastLoadError` before loading.
      const isCurrent = capture();
      set({ motorsLoadError: null });
      await get().fetchMotors(deviceId);
      if (!isCurrent()) return;
      await get().pollMotorState(deviceId);
    },

    applyMotorState: (motors) => set({ motors }),

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),
    pauseMotion: (deviceId) => applyMotion(deviceId, "Pause"),
    repeatPlayMotion: (deviceId) => applyMotion(deviceId, "RepeatPlay"),
    seekMotion: (deviceId, seconds) => applyMotion(deviceId, "Seek", seconds),

    moveMotor: async (deviceId, motorId, position) => {
      // Optimistic update so the tile does not snap back to the pre-drag angle while the command
      // is in flight — the motor-status polling loop (when enabled) reconciles it shortly after.
      set({
        motors: get().motors.map((motor) =>
          motor.id === motorId
            ? {
                ...motor,
                position,
                anglePosition: rawToAngle(motor, position),
                positionDisplay: formatPositionDisplay(motor, position),
              }
            : motor,
        ),
      });

      try {
        await deviceMoveMotor(deviceId, motorId, position);
      } catch {
        // `ipc/invoke.ts` already toasted this (Phase 18) — fire-and-forget, matching
        // `SendBinaryCommandAsync`, so the optimistic update above stands; the next status
        // refresh reconciles it.
      }
    },
  };
};
