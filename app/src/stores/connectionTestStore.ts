import { create } from "zustand";
import { backendConnectionTest, backendConnectionTestCancel } from "@/ipc/backend";
import type { BackendConnectionTestOverridesDto } from "@/ipc/BackendConnectionTestOverridesDto";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";

export interface ConnectionTestState {
  running: boolean;
  /** Live rows while running (from the event), replaced by `report.steps` when the command returns. */
  steps: BackendConnectionTestStepDto[];
  report: BackendConnectionTestReportDto | null;
  /** The command's `Err` (already toasted by `ipc/invoke.ts`), kept for inline display. */
  errorMessage: string | null;
  run: (overrides: BackendConnectionTestOverridesDto | null) => Promise<void>;
  applyStep: (step: BackendConnectionTestStepDto) => void;
  cancel: () => Promise<void>;
  reset: () => void;
}

export const connectionTestInitialState = {
  running: false,
  steps: [] as BackendConnectionTestStepDto[],
  report: null as BackendConnectionTestReportDto | null,
  errorMessage: null as string | null,
};

export const useConnectionTestStore = create<ConnectionTestState>((set, get) => ({
  ...connectionTestInitialState,

  run: async (overrides) => {
    set({ running: true, steps: [], report: null, errorMessage: null });
    try {
      const report = await backendConnectionTest(overrides);
      set({ report, steps: report.steps });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ running: false });
    }
  },

  applyStep: (step) => {
    if (!get().running) {
      return;
    }
    set((state) => {
      const index = state.steps.findIndex((row) => row.id === step.id);
      if (index === -1) {
        return { steps: [...state.steps, step] };
      }
      const steps = [...state.steps];
      steps[index] = step;
      return { steps };
    });
  },

  cancel: () => backendConnectionTestCancel().then(() => undefined).catch(() => undefined),

  reset: () => set({ ...connectionTestInitialState }),
}));
