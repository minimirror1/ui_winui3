import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDeviceStore } from "./deviceStore";
import { deviceMotionCtrl } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));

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
    useDeviceStore.setState({ devices: {}, order: [], lastSeenAt: {} });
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

  it("sets lastSeenAt[id] for a device on the grid", () => {
    useDeviceStore.setState({
      devices: { 2: device({}) },
      order: [2],
    });

    const before = Date.now();
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));

    expect(useDeviceStore.getState().lastSeenAt[2]).toBeGreaterThanOrEqual(before);
  });

  it("ignores an event for a device the grid no longer shows (replaced by a later scan), adding neither the device nor a lastSeenAt entry", () => {
    useDeviceStore.setState({ devices: {}, order: [], lastSeenAt: {} });

    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));

    expect(useDeviceStore.getState().devices).toEqual({});
    expect(useDeviceStore.getState().lastSeenAt).toEqual({});
  });
});

describe("deviceStore.playMotion/stopMotion", () => {
  const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    mockMotionCtrl.mockReset();
    useDeviceStore.setState({ devices: { 2: device({}) }, order: [2] });
  });

  it("playMotion fires MOTION_CTRL Play and merges the re-pinged DTO", async () => {
    mockMotionCtrl.mockResolvedValue(device({ motionState: "Playing", cardStatus: "Playing" }));

    await useDeviceStore.getState().playMotion(2);

    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Play");
    expect(useDeviceStore.getState().devices[2].motionState).toBe("Playing");
  });

  it("stopMotion fires MOTION_CTRL Stop and merges the re-pinged DTO", async () => {
    mockMotionCtrl.mockResolvedValue(device({ motionState: "Stopped", cardStatus: "Ready" }));

    await useDeviceStore.getState().stopMotion(2);

    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Stop");
    expect(useDeviceStore.getState().devices[2].motionState).toBe("Stopped");
  });

  it("ignores a null DTO without throwing or inventing a device", async () => {
    mockMotionCtrl.mockResolvedValue(null);

    await expect(useDeviceStore.getState().playMotion(2)).resolves.toBeUndefined();

    expect(useDeviceStore.getState().devices[2].motionState).toBe("Idle");
  });

  it("swallows a thrown IPC error (already toasted) without throwing", async () => {
    mockMotionCtrl.mockRejectedValue(new Error("serial timeout"));

    await expect(useDeviceStore.getState().stopMotion(2)).resolves.toBeUndefined();

    expect(useDeviceStore.getState().devices[2].motionState).toBe("Idle");
  });

  it("does not add a device the grid no longer shows (id dropped by a later scan)", async () => {
    useDeviceStore.setState({ devices: {}, order: [] });
    mockMotionCtrl.mockResolvedValue(device({ id: 2, motionState: "Playing" }));

    await useDeviceStore.getState().playMotion(2);

    expect(useDeviceStore.getState().devices).toEqual({});
  });
});

describe("deviceStore.stopAll", () => {
  const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    mockMotionCtrl.mockReset();
    useDeviceStore.setState({
      devices: { 1: device({ id: 1 }), 2: device({ id: 2 }), 3: device({ id: 3 }) },
      order: [1, 2, 3],
    });
  });

  it("calls deviceMotionCtrl Stop for every id in order, continuing past a rejected id and counting it as failed", async () => {
    const calledIds: number[] = [];
    mockMotionCtrl.mockImplementation(async (id) => {
      calledIds.push(id);
      if (id === 2) {
        throw new Error("serial timeout");
      }
      return device({ id, motionState: "Stopped" });
    });

    const result = await useDeviceStore.getState().stopAll();

    expect(calledIds).toEqual([1, 2, 3]);
    expect(mockMotionCtrl).toHaveBeenNthCalledWith(1, 1, "Stop");
    expect(mockMotionCtrl).toHaveBeenNthCalledWith(2, 2, "Stop");
    expect(mockMotionCtrl).toHaveBeenNthCalledWith(3, 3, "Stop");
    expect(result).toEqual({ succeeded: 2, failedIds: [2] });
  });
});
