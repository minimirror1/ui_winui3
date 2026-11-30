import { create } from "zustand";
import { createCoreSlice } from "./deviceDetail/coreSlice";
import { createFilesSlice } from "./deviceDetail/filesSlice";
import { createMotionSlice } from "./deviceDetail/motionSlice";
import { createPowerSlice } from "./deviceDetail/powerSlice";
import type { DeviceDetailState } from "./deviceDetail/types";

// The store is built from slices under `./deviceDetail/`; this module composes them and stays the
// one import path for consumers — everything it exported before the split is re-exported here.
export type { DetailMessage } from "@/lib/detailMessage";
export { canSetPower, isRelayOn } from "./deviceDetail/helpers";
export { selectIsFileOperationRunning } from "./deviceDetail/filesSlice";

export const useDeviceDetailStore = create<DeviceDetailState>((...a) => ({
  ...createCoreSlice(...a),
  ...createMotionSlice(...a),
  ...createFilesSlice(...a),
  ...createPowerSlice(...a),
}));
