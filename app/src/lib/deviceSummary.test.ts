import { describe, expect, it } from "vitest";
import { summarizeDevices } from "./deviceSummary";
import type { MergedDevice } from "./deviceMerge";
import type { DeviceDto } from "@/ipc/DeviceDto";

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return {
    id: 1,
    name: "Device 1",
    isConnected: true,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Stopped",
    cardStatus: "Idle",
    motionProgress: 0,
    powerStatus: "ON",
    hasError: false,
    motorCount: 0,
    addressHex: "—",
    motionDataCount: 0,
    motionCreatedAt: null,
    ...overrides,
  };
}

function row(overrides: Partial<MergedDevice>): MergedDevice {
  return { id: 1, source: "scan", device: device({}), saved: null, ...overrides };
}

describe("summarizeDevices", () => {
  const cases: { name: string; rows: MergedDevice[]; expected: ReturnType<typeof summarizeDevices> }[] = [
    {
      name: "empty grid",
      rows: [],
      expected: { total: 0, playing: 0, paused: 0, stopped: 0, noResponse: 0, error: 0, powerOff: 0 },
    },
    {
      name: "a saved device the scan never found counts as noResponse",
      rows: [row({ device: null, source: "saved" })],
      expected: { total: 1, playing: 0, paused: 0, stopped: 0, noResponse: 1, error: 0, powerOff: 0 },
    },
    {
      name: "a scanned device that stopped answering counts as noResponse, not stopped",
      rows: [row({ device: device({ isConnected: false, motionState: "Stopped" }) })],
      expected: { total: 1, playing: 0, paused: 0, stopped: 0, noResponse: 1, error: 0, powerOff: 0 },
    },
    {
      name: "Playing motionState counts as playing",
      rows: [row({ device: device({ motionState: "Playing" }) })],
      expected: { total: 1, playing: 1, paused: 0, stopped: 0, noResponse: 0, error: 0, powerOff: 0 },
    },
    {
      name: "Paused motionState counts as paused",
      rows: [row({ device: device({ motionState: "Paused" }) })],
      expected: { total: 1, playing: 0, paused: 1, stopped: 0, noResponse: 0, error: 0, powerOff: 0 },
    },
    {
      name: "any other motionState counts as stopped",
      rows: [row({ device: device({ motionState: "Idle" }) })],
      expected: { total: 1, playing: 0, paused: 0, stopped: 1, noResponse: 0, error: 0, powerOff: 0 },
    },
    {
      name: "hasError adds to error on top of the motion-state bucket",
      rows: [row({ device: device({ motionState: "Playing", hasError: true }) })],
      expected: { total: 1, playing: 1, paused: 0, stopped: 0, noResponse: 0, error: 1, powerOff: 0 },
    },
    {
      name: "a non-ON powerStatus adds to powerOff on top of the motion-state bucket",
      rows: [row({ device: device({ motionState: "Playing", powerStatus: "OFF" }) })],
      expected: { total: 1, playing: 1, paused: 0, stopped: 0, noResponse: 0, error: 0, powerOff: 1 },
    },
    {
      name: "powerStatus comparison is case-insensitive",
      rows: [row({ device: device({ powerStatus: "on" }) })],
      expected: { total: 1, playing: 0, paused: 0, stopped: 1, noResponse: 0, error: 0, powerOff: 0 },
    },
    {
      name: "mixed grid tallies every row independently",
      rows: [
        row({ id: 1, device: device({ id: 1, motionState: "Playing" }) }),
        row({ id: 2, device: device({ id: 2, motionState: "Playing" }) }),
        row({ id: 3, device: device({ id: 3, motionState: "Stopped" }) }),
        row({ id: 4, device: null, source: "saved" }),
      ],
      expected: { total: 4, playing: 2, paused: 0, stopped: 1, noResponse: 1, error: 0, powerOff: 0 },
    },
  ];

  for (const { name, rows, expected } of cases) {
    it(name, () => {
      expect(summarizeDevices(rows)).toEqual(expected);
    });
  }
});
