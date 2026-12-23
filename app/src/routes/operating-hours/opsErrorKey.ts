import { deviceErrorDetail } from "@/ipc/backendErrors";

/** Maps a stable `OperatingHoursLoadResultDto.code` to its i18n key; `null` falls back to the raw message. */
export function opsErrorKey(code: string | null): string | null {
  switch (code) {
    case "store_not_selected":
      return "OperatingHours_Error_StoreNotSelected";
    case "invalid_days":
      return "OperatingHours_Error_InvalidHours";
    default:
      return null;
  }
}

/**
 * Why reading a device's stored schedule left nothing to show.
 *
 * - `noResponse` — the device never answered: the read timed out, or there was no link to ask it
 *   over (not connected, backend not reachable).
 * - `deviceError` — the device answered, but with an error (CMD_ERROR) or with a reply that cannot
 *   be used.
 * - `notStored` — the read worked, but the device holds no day data yet.
 */
export type OpsDeviceReadError = "noResponse" | "deviceError" | "notStored";

/**
 * The backend's own text for a query nobody answered (`firmware::try_ok_payload`). The device read
 * result carries no code, so this sentence is all that tells "no response" from the device's own
 * errors. Anchored, so a firmware error text that merely mentions a missing response stays a device
 * error.
 */
const NO_RESPONSE_MESSAGE = /^no response from device\b/i;

/** Sorts the `message` of a read that came back unsuccessful; a read that threw is `noResponse` outright. */
export function classifyDeviceReadFailure(
  message: string,
): Exclude<OpsDeviceReadError, "notStored"> {
  return NO_RESPONSE_MESSAGE.test(message.trim()) ? "noResponse" : "deviceError";
}

const READ_ERROR_KEY: Record<OpsDeviceReadError, string> = {
  noResponse: "OperatingHours_Device_ReadError_NoResponse",
  deviceError: "OperatingHours_Device_ReadError_DeviceError",
  notStored: "OperatingHours_Device_ReadError_NotStored",
};

/** The i18n key of the sentence under the device rows that says why the read left them empty. */
export function opsDeviceReadErrorKey(error: OpsDeviceReadError): string {
  return READ_ERROR_KEY[error];
}

/**
 * The backend text worth showing after that sentence — the device's own words, or the reason
 * there was no link — or `null` when it would only repeat what the sentence already says.
 */
export function opsDeviceReadErrorDetail(
  error: OpsDeviceReadError,
  message: string,
): string | null {
  const detail = message.trim();
  if (error === "notStored" || detail === "" || NO_RESPONSE_MESSAGE.test(detail)) {
    return null;
  }
  return deviceErrorDetail(detail);
}
