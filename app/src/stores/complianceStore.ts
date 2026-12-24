import { create } from "zustand";
import { deviceComplianceCancel, deviceComplianceRun } from "@/ipc/compliance";
import { localizeRawErrorMessage } from "@/ipc/invoke";
import type { ComplianceProgressDto } from "@/ipc/ComplianceProgressDto";
import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";

/**
 * The compliance test's run and its last report. A store, not component state: a run outlives the
 * Inspect tab being left, and the report is still there on return.
 */
export interface ComplianceState {
  /** The device a run is in flight on, or `null`. */
  runningDeviceId: number | null;
  progress: ComplianceProgressDto | null;
  report: ComplianceReportDto | null;
  /** The command's `Err` (already toasted by `ipc/invoke.ts`), kept for inline display. */
  errorMessage: string | null;
  run: (deviceId: number, writeRestore: boolean) => Promise<void>;
  applyProgress: (progress: ComplianceProgressDto) => void;
  cancel: () => Promise<void>;
}

export const complianceInitialState = {
  runningDeviceId: null as number | null,
  progress: null as ComplianceProgressDto | null,
  report: null as ComplianceReportDto | null,
  errorMessage: null as string | null,
};

export const useComplianceStore = create<ComplianceState>((set, get) => ({
  ...complianceInitialState,

  run: async (deviceId, writeRestore) => {
    // Flipped before the first `await`, so a second click never reaches the backend.
    if (get().runningDeviceId !== null) return;
    set({ runningDeviceId: deviceId, progress: null, report: null, errorMessage: null });
    try {
      set({ report: await deviceComplianceRun(deviceId, writeRestore) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ errorMessage: localizeRawErrorMessage(message) });
    } finally {
      set({ runningDeviceId: null, progress: null });
    }
  },

  applyProgress: (progress) => {
    if (get().runningDeviceId === progress.deviceId) set({ progress });
  },

  cancel: () => deviceComplianceCancel().then(() => undefined).catch(() => undefined),
}));
