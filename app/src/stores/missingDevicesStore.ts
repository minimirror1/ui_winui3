import { create } from "zustand";
import { initialRetryState, type RetryState } from "@/lib/missingDevicesRetry";

interface MissingDevicesState extends RetryState {
  /** Last `deviceStore.lastScan.seq` the compare in `useMissingDevicesRetry` handled. */
  handledScanSeq: number;
  setState: (next: RetryState) => void;
  setHandledScanSeq: (seq: number) => void;
  reset: () => void;
  /**
   * Wired to the running retry controller's `retryNow` by `useMissingDevicesRetry`
   * (`docs/scan-saved-devices-plan.md` §10 F1) — a no-op while no controller is mounted, which
   * `MissingDevicesBanner`'s "지금 재검색" button calls directly.
   */
  retryNow: () => void;
}

/** For tests: `useMissingDevicesStore.setState(missingDevicesInitialState)` between cases. */
export const missingDevicesInitialState = {
  ...initialRetryState,
  handledScanSeq: 0,
};

/**
 * Plain mirror of `lib/missingDevicesRetry.ts`'s controller state — the pure module has no
 * Zustand dependency, so `useMissingDevicesRetry` feeds its `onChange` callback into this store,
 * which is what `MissingDevicesBanner`/`MissingDeviceCard` subscribe to.
 */
export const useMissingDevicesStore = create<MissingDevicesState>((set) => ({
  ...missingDevicesInitialState,

  setState: (next) => set(next),
  setHandledScanSeq: (seq) => set({ handledScanSeq: seq }),
  reset: () => set({ ...initialRetryState }),
  retryNow: () => {},
}));
