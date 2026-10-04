import { invoke } from "./invoke";
import type { MotionCancelDto } from "./MotionCancelDto";
import type { MotionFileListingDto } from "./MotionFileListingDto";
import type { MotionPullDto } from "./MotionPullDto";
import type { MotionPushDto } from "./MotionPushDto";

/** `device_list_motion_files` — `GET_FILES (0x20)` filtered to `Motion/`. */
export function deviceListMotionFiles(deviceId: number): Promise<MotionFileListingDto> {
  return invoke<MotionFileListingDto>("device_list_motion_files", { deviceId });
}

/** `device_pull_motion_file` — `CMD_READ_FILE_CHUNK (0x24)` loop + `CMD_FILE_CRC32 (0x25)`. */
export function devicePullMotionFile(deviceId: number, path: string): Promise<MotionPullDto> {
  return invoke<MotionPullDto>("device_pull_motion_file", { deviceId, path });
}

/**
 * `device_push_motion_file` — `CMD_WRITE_FILE_BEGIN (0x26)` → `CMD_WRITE_FILE_CHUNK (0x27)` loop
 * → `CMD_WRITE_FILE_COMMIT (0x28)`. `bytes` crosses the IPC boundary as a plain `number[]`
 * (`Vec<u8>` on the Rust side) — the caller converts a file's `ArrayBuffer` with
 * `Array.from(new Uint8Array(buffer))` before calling this.
 */
export function devicePushMotionFile(
  deviceId: number,
  path: string,
  bytes: number[],
): Promise<MotionPushDto> {
  return invoke<MotionPushDto>("device_push_motion_file", { deviceId, path, bytes });
}

/**
 * `device_cancel_motion_transfer` — stops the motion file transfer in flight.
 *
 * **Idempotent, and it never rejects for being early or late.** Calling it with nothing running
 * answers `cancelled: false`; that is the ordinary idle answer, not a failure, because the UI
 * cannot know whether the transfer ended between the last progress event and the click. The
 * transfer's own `MotionPullDto`/`MotionPushDto` is what reports the outcome — a cancelled one
 * always comes back `success: false` with `cancelled: true`.
 */
export function deviceCancelMotionTransfer(): Promise<MotionCancelDto> {
  return invoke<MotionCancelDto>("device_cancel_motion_transfer");
}
