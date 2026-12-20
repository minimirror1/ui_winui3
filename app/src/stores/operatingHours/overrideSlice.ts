import type { ConflictChoice } from "@/ipc/dateOverride";
import i18n from "@/i18n";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useToastStore } from "@/stores/toastStore";
import { conflictOverrideIds, overrideConflicts, toOverrideWeek } from "./overrideMerge";
import { selectCanSendToDevices } from "./selectors";
import type { OpsConflictAnswer, OpsOverrideConflict, OpsServerDay, OpsSlice } from "./types";

/** Every id a send-all reaches, low to high. */
export function rangeIds(from: number, to: number): number[] {
  const low = Math.min(from, to);
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, index) => low + index);
}

/** The override conflicts of a send to `deviceIds`, from the last snapshot; `null` when there are none. */
export function knownConflict(target: OpsOverrideConflict["target"], deviceIds: number[]): OpsOverrideConflict | null {
  const devices = overrideConflicts(useDateOverrideStore.getState().snapshot, deviceIds);
  return devices.length > 0 ? { target, deviceIds, devices } : null;
}

/** The same from a fresh snapshot — what a send checks right before it goes out. */
export async function freshConflict(
  target: OpsOverrideConflict["target"],
  deviceIds: number[],
): Promise<OpsOverrideConflict | null> {
  await useDateOverrideStore.getState().load();
  return knownConflict(target, deviceIds);
}

/**
 * Tells the date-override engine what was chosen, for the conflicting devices the send reached. Runs even when the page
 * has been left meanwhile: the devices were written, and an "overwrite" the engine never hears of would be undone by
 * its next pass.
 */
export async function settleConflict(
  answer: OpsConflictAnswer,
  succeededIds: readonly number[],
  serverDays: readonly OpsServerDay[],
): Promise<void> {
  const reached = answer.conflict.devices.filter((device) => succeededIds.includes(device.deviceId));
  if (reached.length === 0) return;
  const failure = await useDateOverrideStore
    .getState()
    .resolveOverrideConflict(
      answer.choice,
      reached.map((device) => device.deviceId),
      conflictOverrideIds(reached),
      toOverrideWeek(serverDays),
    );
  // A rejected call has shown its own error.
  if (failure && failure.code !== "rejected") {
    useToastStore.getState().show(i18n.t("OperatingHours_OverrideConflict_ResolveFailed"), {
      variant: "error",
      detail: "message" in failure ? failure.message : failure.code,
    });
  }
}

/** The question a weekly send asks when it would meet date overrides, and the send that follows the answer. */
export const createOverrideSlice: OpsSlice<
  "askSendAllConflict" | "cancelOverrideConflict" | "sendWithConflictChoice"
> = (set, get) => ({
  askSendAllConflict: () => {
    const { deviceRangeFrom, deviceRangeTo } = get();
    const overrideConflict = knownConflict("all", rangeIds(deviceRangeFrom, deviceRangeTo));
    set({ overrideConflict });
    return overrideConflict !== null;
  },

  cancelOverrideConflict: () => set({ overrideConflict: null }),

  sendWithConflictChoice: async (choice: ConflictChoice) => {
    const conflict = get().overrideConflict;
    set({ overrideConflict: null });
    if (!conflict || !selectCanSendToDevices(get())) return;
    const answer = { choice, conflict };
    await (conflict.target === "one" ? get().sendToCurrentDevice(answer) : get().sendToAllDevices(answer));
  },
});
