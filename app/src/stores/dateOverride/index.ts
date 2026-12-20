import { create } from "zustand";
import {
  dateOverrideDelete,
  dateOverrideGetAudit,
  dateOverrideList,
  dateOverrideReconcileNow,
  dateOverrideReincludeDevice,
  dateOverrideResolveConflict,
  dateOverrideRetryDevice,
  dateOverrideRetryFailed,
  dateOverrideSetEnabled,
  dateOverrideUpsert,
  type ConflictChoice,
  type DateOverrideAuditEntry,
  type DateOverrideEditError,
  type DateOverrideEditResult,
  type DateOverrideInput,
  type DateOverrideSnapshot,
  type Week,
} from "@/ipc/dateOverride";

/**
 * What an edit came to: `null` = done, else why it was refused. `"rejected"` = the call itself failed, and
 * `ipc/invoke.ts` has already shown the error.
 */
export type DateOverrideEditFailure = DateOverrideEditError | { code: "rejected" };

interface DateOverrideState {
  /** The Rust worker's last word; `null` until the first one arrives. */
  snapshot: DateOverrideSnapshot | null;
  /** Never rejects: without a backend the last snapshot stays. */
  load: () => Promise<void>;
  applySnapshot: (snapshot: DateOverrideSnapshot) => void;

  saveOverride: (input: DateOverrideInput) => Promise<DateOverrideEditFailure | null>;
  deleteOverride: (id: string) => Promise<DateOverrideEditFailure | null>;
  setOverrideEnabled: (id: string, enabled: boolean) => Promise<DateOverrideEditFailure | null>;
  reincludeOverrideDevice: (id: string, deviceId: number) => Promise<DateOverrideEditFailure | null>;
  retryFailedOverrides: () => Promise<void>;
  retryOverrideDevice: (deviceId: number) => Promise<void>;
  reconcileOverrides: () => Promise<void>;
  /** The operator's answer to the conflict dialog, for the devices the weekly send reached. */
  resolveOverrideConflict: (
    choice: ConflictChoice,
    deviceIds: number[],
    overrideIds: string[],
    weekly: Week,
  ) => Promise<DateOverrideEditFailure | null>;
  /** Newest first; `null` when it could not be read. */
  readOverrideAudit: () => Promise<DateOverrideAuditEntry[] | null>;
}

async function edit(call: Promise<DateOverrideEditResult>): Promise<DateOverrideEditFailure | null> {
  try {
    return (await call).error;
  } catch {
    return { code: "rejected" };
  }
}

/** For a command whose failure `ipc/invoke.ts` has already toasted and that has nothing to undo here. */
async function settled(call: Promise<unknown>): Promise<void> {
  try {
    await call;
  } catch {
    // Already shown.
  }
}

/** Counts snapshots, so a slow `load()` cannot put an older one over an event's. */
let snapshotSeq = 0;

/**
 * 「날짜별 예외」 as the screens see it. The Rust worker owns the list, the jobs and every write; this only holds
 * its last snapshot and passes the operator's edits on. No action here sends anything to a device.
 */
export const useDateOverrideStore = create<DateOverrideState>((set, get) => ({
  snapshot: null,

  load: async () => {
    const seq = snapshotSeq;
    try {
      const snapshot = await dateOverrideList();
      if (seq === snapshotSeq) {
        get().applySnapshot(snapshot);
      }
    } catch {
      // No Tauri runtime (tests, web preview): keep what is there.
    }
  },

  applySnapshot: (snapshot) => {
    snapshotSeq += 1;
    set({ snapshot });
  },

  saveOverride: (input) => edit(dateOverrideUpsert(input)),
  deleteOverride: (id) => edit(dateOverrideDelete(id)),
  setOverrideEnabled: (id, enabled) => edit(dateOverrideSetEnabled(id, enabled)),
  reincludeOverrideDevice: (id, deviceId) => edit(dateOverrideReincludeDevice(id, deviceId)),
  retryFailedOverrides: () => settled(dateOverrideRetryFailed()),
  retryOverrideDevice: (deviceId) => settled(dateOverrideRetryDevice(deviceId)),
  reconcileOverrides: () => settled(dateOverrideReconcileNow()),
  resolveOverrideConflict: (choice, deviceIds, overrideIds, weekly) =>
    edit(dateOverrideResolveConflict(choice, deviceIds, overrideIds, weekly)),

  readOverrideAudit: async () => {
    try {
      return await dateOverrideGetAudit();
    } catch {
      return null;
    }
  },
}));
