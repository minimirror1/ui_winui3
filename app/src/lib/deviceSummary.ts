import type { MergedDevice } from "@/lib/deviceMerge";

/**
 * Dashboard operations-overview counts (§A6). `noResponse` covers both a saved device the scan
 * never found (`device === null`) and a scanned device that stopped answering
 * (`isConnected === false`); `playing`/`paused`/`stopped` partition the rest by `motionState`.
 * `error`/`powerOff` are independent flags on top of that partition, not a fourth bucket — a
 * connected device can be both `playing` and `error` at once.
 */
export interface DeviceSummary {
  total: number;
  playing: number;
  paused: number;
  stopped: number;
  noResponse: number;
  error: number;
  powerOff: number;
}

export function summarizeDevices(rows: MergedDevice[]): DeviceSummary {
  let playing = 0;
  let paused = 0;
  let stopped = 0;
  let noResponse = 0;
  let error = 0;
  let powerOff = 0;

  for (const row of rows) {
    const device = row.device;
    if (device === null || device.isConnected === false) {
      noResponse += 1;
      continue;
    }
    if (device.motionState === "Playing") {
      playing += 1;
    } else if (device.motionState === "Paused") {
      paused += 1;
    } else {
      stopped += 1;
    }
    if (device.hasError) {
      error += 1;
    }
    if (device.powerStatus?.toUpperCase() !== "ON") {
      powerOff += 1;
    }
  }

  return { total: rows.length, playing, paused, stopped, noResponse, error, powerOff };
}
