import type { DeviceDto } from "@/ipc/DeviceDto";
import type { UpdaterStatus } from "@/ipc/updater";

/** A promise settled from outside, so a test controls exactly when an awaited call "returns". */
export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * A freshly-listed, idle, powered-off `DeviceDto`, so a test names only the fields it reads.
 * `name` stays "Device 1" when `id` is overridden — tests that want them tied pass both.
 */
export function makeDevice(overrides: Partial<DeviceDto> = {}): DeviceDto {
  return {
    id: 1,
    name: "Device 1",
    isConnected: true,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Idle",
    cardStatus: "Idle",
    motionProgress: 0,
    powerStatus: "OFF",
    hasError: false,
    motorCount: 0,
    addressHex: "—",
    motionDataCount: 0,
    motionCreatedAt: null,
    pingTotal: 0,
    pingOk: 0,
    consecutivePingMisses: 0,
    pingMissThreshold: 3,
    ...overrides,
  };
}

/** An idle `UpdaterStatus` for a PC that has never checked (nothing on offer, no error), so a test names only what it reads. */
export function makeUpdaterStatus(overrides: Partial<UpdaterStatus> = {}): UpdaterStatus {
  return {
    state: "idle",
    currentVersion: "1.1.19",
    channel: "stable",
    lastCheckAt: null,
    available: null,
    progress: null,
    error: null,
    required: false,
    notConfiguredReason: null,
    safeMode: null,
    waitingFor: [],
    launchFailure: null,
    ...overrides,
  };
}

/** An element's `aria-describedby` ids minus `TimeInput24`'s own format hint (a `hidden` span), in order. */
export function describedByIds(element: HTMLElement): string[] {
  return (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((id) => id !== "" && !document.getElementById(id)?.hidden);
}
