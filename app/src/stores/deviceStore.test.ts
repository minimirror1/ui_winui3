import { beforeEach, describe, expect, it } from "vitest";
import { useDeviceStore } from "./deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return {
    id: 2,
    name: "Device 2",
    isConnected: false,
    statusMessage: "Unknown",
    motionTotalTimeMs: 0,
    motionCurrentTimeMs: 0,
    motionState: "Idle",
    cardStatus: "Fault",
    motionProgress: 0,
    powerStatus: "OFF",
    hasError: false,
    motorCount: 0,
    addressHex: "—",
    motionDataCount: 0,
    motionCreatedAt: null,
    ...overrides,
  };
}

describe("deviceStore.applyDeviceStatus", () => {
  beforeEach(() => {
    useDeviceStore.setState({ devices: {}, order: [] });
  });

  it("merges a device://status-changed event onto the matching card", () => {
    useDeviceStore.setState({
      devices: { 2: device({}) },
      order: [2],
    });

    useDeviceStore.getState().applyDeviceStatus(
      device({ isConnected: true, statusMessage: "Running", cardStatus: "Ready" }),
    );

    expect(useDeviceStore.getState().devices[2].isConnected).toBe(true);
    expect(useDeviceStore.getState().devices[2].statusMessage).toBe("Running");
  });

  it("ignores an event for a device the grid no longer shows (replaced by a later scan)", () => {
    useDeviceStore.setState({ devices: {}, order: [] });

    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));

    expect(useDeviceStore.getState().devices).toEqual({});
  });
});
