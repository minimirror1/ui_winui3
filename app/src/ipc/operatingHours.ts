import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { DeviceScheduleFileDto } from "./DeviceScheduleFileDto";
import type { OperatingHoursCompareResultDto } from "./OperatingHoursCompareResultDto";
import type { OperatingHoursDayDto } from "./OperatingHoursDayDto";
import type { OperatingHoursDeviceReadDto } from "./OperatingHoursDeviceReadDto";
import type { OperatingHoursLoadResultDto } from "./OperatingHoursLoadResultDto";
import type { OperatingHoursWriteResultDto } from "./OperatingHoursWriteResultDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */

/** `OperatingHoursSource.LoadAsync` — server detail, falling back to the local cache. */
export function opsLoadFromServer(): Promise<OperatingHoursLoadResultDto> {
  return invoke<OperatingHoursLoadResultDto>("ops_load_from_server");
}

/** `OperatingHoursSource.SaveAsync` — push the edited days, then re-load the canonical state. */
export function opsPushToServer(days: OperatingHoursDayDto[]): Promise<OperatingHoursLoadResultDto> {
  return invokeWithToast<OperatingHoursLoadResultDto>("ops_push_to_server", { days });
}

/** The schedule a device has stored — GetFile on `Setting/MT_SC.TXT`. A read, never a write. */
export function deviceReadScheduleFile(deviceId: number): Promise<DeviceScheduleFileDto> {
  return invoke<DeviceScheduleFileDto>("device_read_schedule_file", { deviceId });
}

/**
 * `SerialService.GetOperatingHoursAsync` — GET_OPERATE_TIME, for diagnostics only: the first call
 * after a device boots always fails. Use {@link deviceReadScheduleFile} to learn what is stored.
 */
export function deviceGetOperatingHours(deviceId: number): Promise<OperatingHoursDeviceReadDto> {
  return invoke<OperatingHoursDeviceReadDto>("device_get_operating_hours", { deviceId });
}

/** `SerialService.SetOperatingHoursAsync` — SET_OPERATE_TIME to one device. */
export function opsSendToDevice(
  deviceId: number,
  days: OperatingHoursDayDto[],
): Promise<OperatingHoursWriteResultDto> {
  return invokeWithToast<OperatingHoursWriteResultDto>("ops_send_to_device", { deviceId, days });
}

/** `OperatingHoursDeviceSyncService.SyncRangeAsync` — SET_OPERATE_TIME to every device in range. */
export function opsSendToDeviceRange(
  startDeviceId: number,
  endDeviceId: number,
  days: OperatingHoursDayDto[],
): Promise<OperatingHoursWriteResultDto[]> {
  return invokeWithToast<OperatingHoursWriteResultDto[]>("ops_send_to_device_range", {
    startDeviceId,
    endDeviceId,
    days,
  });
}

/** `OperatingHoursSyncViewModel.CompareCurrentDeviceAsync`. */
export function opsCompareDevice(
  deviceId: number,
  days: OperatingHoursDayDto[],
): Promise<OperatingHoursCompareResultDto> {
  return invokeWithToast<OperatingHoursCompareResultDto>("ops_compare_device", { deviceId, days });
}

/** `OperatingHoursSyncViewModel.CompareAllDevicesAsync`. */
export function opsCompareDeviceRange(
  startDeviceId: number,
  endDeviceId: number,
  days: OperatingHoursDayDto[],
): Promise<OperatingHoursCompareResultDto[]> {
  return invokeWithToast<OperatingHoursCompareResultDto[]>("ops_compare_device_range", {
    startDeviceId,
    endDeviceId,
    days,
  });
}
