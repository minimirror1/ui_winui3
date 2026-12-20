import { DEVICE_ID_MAX, DEVICE_ID_MIN } from "@/lib/deviceId";
import { intToPaddedId } from "@/lib/format";
import { useOperatingHoursStore, type OpsSendBlockedReason } from "@/stores/operatingHoursStore";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { deviceOverrideLines, type DeviceOverrideLine } from "@/stores/operatingHours/overrideMerge";
import type { OpsDiffField } from "../diff";
import type { OpsDeviceReadError } from "../opsErrorKey";

export const BADGE_LABEL_KEY: Record<string, string> = {
  idle: "OperatingHours_Device_Status_NotRead",
  ok: "OperatingHours_Device_Status_Match",
  diff: "OperatingHours_Device_Status_Mismatch",
  err: "OperatingHours_Device_Status_NoResponse",
};

/** The `"err"` badge says which way the read failed; without a recorded kind it keeps its old label. */
export const ERR_BADGE_LABEL_KEY: Record<OpsDeviceReadError, string> = {
  noResponse: "OperatingHours_Device_Status_NoResponse",
  deviceError: "OperatingHours_Device_Status_DeviceError",
  notStored: "OperatingHours_Device_Status_NotStored",
};

/** Ties the note under the send buttons to the buttons it explains. */
export const SEND_BLOCKED_REASON_ID = "ops-send-blocked-reason";

/** What the note under the send buttons says, by what holds them off. */
export const SEND_BLOCKED_NOTE_KEY: Record<OpsSendBlockedReason, string> = {
  notLoaded: "OperatingHours_Device_SendBlocked_NotLoaded",
  loadFailed: "OperatingHours_Device_SendBlocked_LoadFailed",
  equalTimes: "OperatingHours_Device_SendBlocked_EqualTimes",
  invalidTimes: "OperatingHours_Device_SendBlocked_InvalidTimes",
};

/** The compare dialog's names for the fields a device day can differ in. */
export const DIFF_FIELD_KEY: Record<OpsDiffField, string> = {
  closed: "OperatingHours_Compare_DiffField_Closed",
  open: "OperatingHours_Compare_DiffField_Open",
  close: "OperatingHours_Compare_DiffField_Close",
};

/** `#03` — how the pane writes a device ID everywhere (select, chips, results); same digits as the dashboard. */
export function deviceIdText(id: number): string {
  return `#${intToPaddedId(id)}`;
}

/** The compare dialog's status names, for the chips under the bar after a compare-all. */
export const COMPARE_STATUS_KEY: Record<string, string> = {
  match: "OperatingHours_Compare_Status_Match",
  diff: "OperatingHours_Compare_Status_Diff",
  error: "OperatingHours_Compare_Status_Error",
};

export const COMPARE_STATUS_MARK: Record<string, string> = { match: "✓", diff: "≠", error: "✕" };

/**
 * What the ID select lists: every ID in `from..=to`, held to the 1–254 a device can have so a
 * half-typed range ("1–99999999") stays a short list. The selected ID is always one of them — an
 * inverted range (mid-edit) holds none, and a `<select>` whose value matches no option shows its
 * first one instead: the wrong device, beside buttons that read and write the selected one.
 */
export function deviceIdOptions(from: number, to: number, selected: number): number[] {
  const ids: number[] = [];
  for (let id = Math.max(from, DEVICE_ID_MIN); id <= Math.min(to, DEVICE_ID_MAX); id += 1) {
    ids.push(id);
  }
  return ids.includes(selected) ? ids : [...ids, selected].sort((a, b) => a - b);
}

/** The days a date override owns on the device the pane shows, Monday first. */
export function useCurrentOverrideLines(): DeviceOverrideLine[] {
  const deviceId = useOperatingHoursStore((state) => state.currentDeviceId);
  return deviceOverrideLines(
    useDateOverrideStore((state) => state.snapshot),
    deviceId,
  );
}

/** A read, a send, a batch or a compare is running: the pane's device buttons and chips wait for it. */
export function useDevicePaneBusy(): boolean {
  const deviceReading = useOperatingHoursStore((state) => state.deviceReading);
  const deviceSending = useOperatingHoursStore((state) => state.deviceSending);
  const isBatchInProgress = useOperatingHoursStore((state) => state.isBatchInProgress);
  const compareBusy = useOperatingHoursStore((state) => state.compareBusy);
  return deviceReading || deviceSending || isBatchInProgress || compareBusy;
}
