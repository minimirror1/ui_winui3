/**
 * The ids one device can have: `acc_protocol::UNICAST_MIN..=UNICAST_MAX`. 0 is the host's own
 * id and 255 addresses every device at once, so neither is a device number — the backend refuses
 * both with "device id must be 1–254 (got N)".
 */
export const DEVICE_ID_MIN = 1;
export const DEVICE_ID_MAX = 254;

/** Whether `n` addresses exactly one device. */
export function isUnicastDeviceId(n: number): boolean {
  return Number.isInteger(n) && n >= DEVICE_ID_MIN && n <= DEVICE_ID_MAX;
}
