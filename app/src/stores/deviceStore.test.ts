import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDashboardLockStore } from "./dashboardLockStore";
import { useDeviceStore } from "./deviceStore";
import { deviceMotionCtrl, deviceScan, deviceScanCancel, deviceStopAll } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceStopAll: vi.fn(),
  deviceScan: vi.fn(),
  deviceScanCancel: vi.fn(),
}));

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return makeDevice({
    id: 2,
    name: "Device 2",
    isConnected: false,
    cardStatus: "Fault",
    ...overrides,
  });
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

describe("deviceStore.lastResponseAt", () => {
  const mockScan = vi.mocked(deviceScan);

  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 });
    mockScan.mockReset();
    useDeviceStore.setState({
      devices: { 2: device({}) },
      order: [2],
      lastSeenAt: {},
      lastResponseAt: {},
      isScanning: false,
    });
    return () => vi.useRealTimers();
  });

  it("stamps a connected status event but not a failed poll, which still stamps lastSeenAt", () => {
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));
    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 2: 10_000 });

    vi.setSystemTime(15_000);
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: false }));
    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 2: 10_000 });
    expect(useDeviceStore.getState().lastSeenAt[2]).toBe(15_000);
  });

  it("a miss absorbed below the threshold leaves the device connected but is not a response", () => {
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));

    vi.setSystemTime(15_000);
    useDeviceStore
      .getState()
      .applyDeviceStatus(device({ isConnected: true, pingTotal: 2, pingOk: 1, consecutivePingMisses: 1 }));

    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 2: 10_000 });
  });

  it("the status re-sent by 집계 초기화 updates the figures without stamping either time", () => {
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true, pingTotal: 8, pingOk: 8 }));

    vi.setSystemTime(15_000);
    useDeviceStore.getState().applyDeviceStatus(device({ isConnected: true }));

    expect(useDeviceStore.getState().devices[2].pingTotal).toBe(0);
    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 2: 10_000 });
    expect(useDeviceStore.getState().lastSeenAt[2]).toBe(10_000);
  });

  it("noteResponse stamps any connected DTO, even off the grid, and ignores a disconnected one", () => {
    useDeviceStore.getState().noteResponse(device({ id: 9, isConnected: true }));
    useDeviceStore.getState().noteResponse(device({ id: 2, isConnected: false }));
    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 9: 10_000 });
  });

  it("addFoundDevice and a completed scan stamp the devices that answered, keeping older entries", async () => {
    useDeviceStore.setState({ lastResponseAt: { 4: 1 } });
    useDeviceStore.getState().addFoundDevice(device({ id: 6, isConnected: true }));
    vi.setSystemTime(20_000);
    mockScan.mockResolvedValue({ devices: [device({ id: 5, isConnected: true })], cancelled: false });

    await useDeviceStore.getState().scan(1, 10);

    expect(useDeviceStore.getState().lastResponseAt).toEqual({ 4: 1, 5: 20_000, 6: 10_000 });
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

describe("deviceStore.withMotionPending — dashboard lock", () => {
  beforeEach(() => {
    useDeviceStore.setState({ motionPending: {} });
    return () => useDashboardLockStore.getState().lock();
  });

  it("drops the command while locked and runs it once unlocked", async () => {
    const command = vi.fn().mockResolvedValue(undefined);
    useDashboardLockStore.getState().lock();

    await expect(useDeviceStore.getState().withMotionPending(2, command)).resolves.toBeUndefined();
    expect(command).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().motionPending).toEqual({});

    useDashboardLockStore.getState().unlock();
    await useDeviceStore.getState().withMotionPending(2, command);
    expect(command).toHaveBeenCalledTimes(1);
  });

  it("refuses a command after the deadline even if no tick has run since (suspended timer)", async () => {
    const command = vi.fn().mockResolvedValue(undefined);
    useDashboardLockStore.setState({ locked: false, unlockDeadlineMs: Date.now() - 1, secondsRemaining: 12 });

    await useDeviceStore.getState().withMotionPending(2, command);

    expect(command).not.toHaveBeenCalled();
    expect(useDashboardLockStore.getState().locked).toBe(true);
  });
});

describe("deviceStore.stopAll", () => {
  const stop = vi.mocked(deviceStopAll);
  beforeEach(() => stop.mockReset());

  it("returns the shared Rust outcome while dashboard playback is locked", async () => {
    useDashboardLockStore.getState().lock();
    stop.mockResolvedValue({ succeeded: [1, 3], failed: [2] });
    expect(await useDeviceStore.getState().stopAll()).toEqual({ succeeded: 2, failedIds: [2] });
    expect(stop).toHaveBeenCalledOnce();
  });

  it("prevents overlapping stop-all requests and releases the guard after failure", async () => {
    let reject!: (error: Error) => void;
    stop.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const first = useDeviceStore.getState().stopAll();
    expect(await useDeviceStore.getState().stopAll()).toBeNull();
    reject(new Error("disconnected"));
    await expect(first).resolves.toEqual({ succeeded: 0, failedIds: useDeviceStore.getState().order });
    stop.mockResolvedValue({ succeeded: [1], failed: [] });
    expect(await useDeviceStore.getState().stopAll()).toEqual({ succeeded: 1, failedIds: [] });
  });
});

describe("deviceStore.scan", () => {
  const mockScan = vi.mocked(deviceScan);

  beforeEach(() => {
    mockScan.mockReset();
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanProgress: null,
      scanLog: [],
      lastScan: null,
    });
  });

  it("clears the log and appends a started line then a completed line on success", async () => {
    mockScan.mockResolvedValue({ devices: [device({ id: 5 })], cancelled: false });

    await useDeviceStore.getState().scan(1, 10);

    const log = useDeviceStore.getState().scanLog;
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ id: null, phase: "started" });
    expect(log[1]).toMatchObject({ id: null, phase: "completed", message: "1" });
  });

  it("appends a failed line and sets lastScan.failed on rejection, rethrowing the error", async () => {
    mockScan.mockRejectedValue(new Error("serial timeout"));

    await expect(useDeviceStore.getState().scan(1, 10)).rejects.toThrow("serial timeout");

    const log = useDeviceStore.getState().scanLog;
    expect(log[log.length - 1]).toMatchObject({
      id: null,
      phase: "failed",
      message: "serial timeout",
    });
    expect(useDeviceStore.getState().lastScan?.failed).toBe(true);
  });

  it("increments lastScan.seq on every completion, success or failure", async () => {
    mockScan.mockResolvedValueOnce({ devices: [], cancelled: false });
    await useDeviceStore.getState().scan(1, 10);
    expect(useDeviceStore.getState().lastScan?.seq).toBe(1);

    mockScan.mockRejectedValueOnce(new Error("fail"));
    await expect(useDeviceStore.getState().scan(1, 10)).rejects.toThrow();
    expect(useDeviceStore.getState().lastScan?.seq).toBe(2);
  });

  it("defaults trigger to manual when not given", async () => {
    mockScan.mockResolvedValue({ devices: [], cancelled: false });

    await useDeviceStore.getState().scan(1, 10);

    expect(useDeviceStore.getState().lastScan).toMatchObject({ trigger: "manual", failed: false });
  });

  it("records the trigger passed in (e.g. boot)", async () => {
    mockScan.mockResolvedValue({ devices: [], cancelled: false });

    await useDeviceStore.getState().scan(1, 10, "boot");

    expect(useDeviceStore.getState().lastScan).toMatchObject({ trigger: "boot" });
  });

  it("a cancelled scan keeps the grid and lastScan, and logs how many it had found", async () => {
    const previousLastScan = {
      seq: 3,
      startId: 1,
      endId: 5,
      trigger: "manual" as const,
      completedAt: 1,
      failed: false,
    };
    useDeviceStore.setState({
      devices: { 2: device({ id: 2 }) },
      order: [2],
      lastSeenAt: { 2: 100 },
      lastScan: previousLastScan,
    });
    mockScan.mockResolvedValue({ devices: [device({ id: 7 })], cancelled: true });

    await useDeviceStore.getState().scan(1, 254);

    const state = useDeviceStore.getState();
    expect(state.order).toEqual([2]);
    expect(Object.keys(state.devices)).toEqual(["2"]);
    expect(state.lastSeenAt).toEqual({ 2: 100 });
    expect(state.lastScan).toBe(previousLastScan);
    expect(state.isScanning).toBe(false);
    expect(state.scanLog[state.scanLog.length - 1]).toMatchObject({
      id: null,
      phase: "cancelled",
      message: "1",
    });
  });
});

describe("deviceStore.cancelScan", () => {
  const mockScan = vi.mocked(deviceScan);
  const mockCancel = vi.mocked(deviceScanCancel);

  beforeEach(() => {
    mockScan.mockReset();
    mockCancel.mockReset().mockResolvedValue(true);
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanCancelRequested: false,
      scanProgress: null,
      scanLog: [],
      lastScan: null,
    });
  });

  it("is a no-op while no scan is running", async () => {
    await useDeviceStore.getState().cancelScan();

    expect(mockCancel).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().scanCancelRequested).toBe(false);
  });

  it("asks Rust once per scan, and the flag resets when the scan ends", async () => {
    let finish: (value: { devices: DeviceDto[]; cancelled: boolean }) => void = () => {};
    mockScan.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const scanning = useDeviceStore.getState().scan(1, 10);

    await useDeviceStore.getState().cancelScan();
    await useDeviceStore.getState().cancelScan();

    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(useDeviceStore.getState().scanCancelRequested).toBe(true);

    finish({ devices: [], cancelled: true });
    await scanning;

    expect(useDeviceStore.getState().scanCancelRequested).toBe(false);
    expect(useDeviceStore.getState().isScanning).toBe(false);
  });

  it("a cancel that lost the race to completion still applies the full result", async () => {
    let finish: (value: { devices: DeviceDto[]; cancelled: boolean }) => void = () => {};
    mockScan.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mockCancel.mockResolvedValue(false);
    const scanning = useDeviceStore.getState().scan(1, 10);

    await useDeviceStore.getState().cancelScan();
    finish({ devices: [device({ id: 4 })], cancelled: false });
    await scanning;

    expect(useDeviceStore.getState().order).toEqual([4]);
    expect(useDeviceStore.getState().lastScan?.seq).toBe(1);
  });
});

describe("deviceStore.appendScanLog", () => {
  beforeEach(() => {
    useDeviceStore.setState({ scanLog: [] });
  });

  it("caps the log at 1000 entries, dropping the oldest", () => {
    for (let i = 0; i < 1005; i += 1) {
      useDeviceStore
        .getState()
        .appendScanLog({ id: i, phase: "probing", message: "", elapsedMs: 0 });
    }

    const log = useDeviceStore.getState().scanLog;
    expect(log).toHaveLength(1000);
    expect(log[0].id).toBe(5);
    expect(log[log.length - 1].id).toBe(1004);
  });
});
