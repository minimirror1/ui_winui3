import { beforeEach, describe, expect, it, vi } from "vitest";
import { dateOverrideList, dateOverrideResolveConflict } from "@/ipc/dateOverride";
import { deviceReadScheduleFile, opsSendToDevice, opsSendToDeviceRange } from "@/ipc/operatingHours";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { useToastStore } from "@/stores/toastStore";
import { CLOSED, makeOverride, makeSnapshot, open } from "@/test/dateOverrideFixtures";
import { deferred } from "@/test/fixtures";

vi.mock("@/ipc/operatingHours", () => ({
  opsLoadFromServer: vi.fn(),
  opsPushToServer: vi.fn(),
  deviceReadScheduleFile: vi.fn(),
  opsSendToDevice: vi.fn(),
  opsSendToDeviceRange: vi.fn(),
  opsCompareDevice: vi.fn(),
  opsCompareDeviceRange: vi.fn(),
}));
vi.mock("@/ipc/dateOverride", () => ({ dateOverrideList: vi.fn(), dateOverrideResolveConflict: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));
vi.mock("@/ipc/backend", () => ({ backendGetSettings: vi.fn() }));

const ops = () => useOperatingHoursStore.getState();
const ok = (deviceId: number, success = true) => ({ deviceId, success, checksum: 1, message: success ? "OK" : "x" });
/** The day rows of a send, in the IPC's shape. */
const friday = (days: unknown) =>
  (days as { dayOfWeek: string; openMinutes: number; closeMinutes: number }[]).find((day) => day.dayOfWeek === "FRI");

/** Friday 12/25 closed on devices 2 and 3; device 1 and 4 are free. */
const SNAPSHOT = makeSnapshot({
  devices: [1, 2, 3, 4],
  overrides: [makeOverride({ scope: { type: "include", deviceIds: [2, 3] } })],
});

/** The server's week as the engine takes it: 09:00–21:00 daily. */
const SERVER_WEEK = Array.from({ length: 7 }, () => open(540, 1260));

beforeEach(() => {
  vi.clearAllMocks();
  ops().reset();
  useToastStore.setState({ toasts: [] });
  useDateOverrideStore.setState({ snapshot: null });
  vi.mocked(dateOverrideList).mockResolvedValue(SNAPSHOT);
  vi.mocked(dateOverrideResolveConflict).mockResolvedValue({ id: null, error: null });
  vi.mocked(deviceReadScheduleFile).mockResolvedValue({ success: false, days: [], message: "x" } as never);
  vi.mocked(opsSendToDevice).mockImplementation((deviceId) => Promise.resolve(ok(deviceId)));
  vi.mocked(opsSendToDeviceRange).mockImplementation((from, to) =>
    Promise.resolve(Array.from({ length: to - from + 1 }, (_, index) => ok(from + index))),
  );
  useOperatingHoursStore.setState((state) => ({
    storeId: "store-1",
    loadStatus: "loaded",
    schedule: { storeId: "store-1", storeName: "S", timezone: "Asia/Seoul", modifiedAt: null, checksum: 1, days: [] },
    currentDeviceId: 2,
    deviceRangeFrom: 1,
    deviceRangeTo: 4,
    serverDays: state.serverDays.map((day) => ({ ...day, openMinutes: 540, closeMinutes: 1260, isClosed: false })),
  }));
});

describe("a send to one device under a date override", () => {
  it("writes nothing and asks, going by a fresh snapshot rather than the last one", async () => {
    useDateOverrideStore.setState({ snapshot: makeSnapshot() });
    await ops().sendToCurrentDevice();

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(ops().deviceSending).toBe(false);
    expect(ops().overrideConflict).toMatchObject({ target: "one", deviceIds: [2], devices: [{ deviceId: 2 }] });
  });

  it("sends at once to a device no override reaches", async () => {
    useOperatingHoursStore.setState({ currentDeviceId: 1 });
    await ops().sendToCurrentDevice();
    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    expect(dateOverrideResolveConflict).not.toHaveBeenCalled();
  });

  it("A: keeps the override's line, and makes the server's week the baseline", async () => {
    await ops().sendToCurrentDevice();
    await ops().sendWithConflictChoice("keepOverrides");

    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
    const [deviceId, days] = vi.mocked(opsSendToDevice).mock.calls[0];
    expect(deviceId).toBe(2);
    expect(friday(days)).toMatchObject({ openMinutes: 0, closeMinutes: 0 });
    expect(days.find((day) => day.dayOfWeek === "MON")).toMatchObject({ openMinutes: 540, closeMinutes: 1260 });
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("keepOverrides", [2], ["xmas"], SERVER_WEEK);
    expect(ops().overrideConflict).toBeNull();
  });

  it("B: sends the server's week and takes the device out of the override", async () => {
    await ops().sendToCurrentDevice();
    await ops().sendWithConflictChoice("overwriteExclude");

    expect(friday(vi.mocked(opsSendToDevice).mock.calls[0][1])).toMatchObject({ openMinutes: 540, closeMinutes: 1260 });
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("overwriteExclude", [2], ["xmas"], SERVER_WEEK);
  });

  it("cancel sends nothing and records nothing", async () => {
    await ops().sendToCurrentDevice();
    ops().cancelOverrideConflict();
    await ops().sendWithConflictChoice("overwriteExclude");

    expect(opsSendToDevice).not.toHaveBeenCalled();
    expect(dateOverrideResolveConflict).not.toHaveBeenCalled();
  });

  it("records no choice for a device that refused the send", async () => {
    vi.mocked(opsSendToDevice).mockResolvedValue(ok(2, false));
    await ops().sendToCurrentDevice();
    await ops().sendWithConflictChoice("overwriteExclude");
    expect(dateOverrideResolveConflict).not.toHaveBeenCalled();
  });

  it("records the choice even when the page was left while the send ran", async () => {
    const answer = deferred<ReturnType<typeof ok>>();
    vi.mocked(opsSendToDevice).mockReturnValue(answer.promise);
    await ops().sendToCurrentDevice();
    const sending = ops().sendWithConflictChoice("overwriteExclude");
    await vi.waitFor(() => expect(opsSendToDevice).toHaveBeenCalled());
    ops().reset();
    answer.resolve(ok(2));
    await sending;
    expect(dateOverrideResolveConflict).toHaveBeenCalledTimes(1);
  });

  it("says so when the engine refuses the choice", async () => {
    vi.mocked(dateOverrideResolveConflict).mockResolvedValue({ id: null, error: { code: "storage", message: "disk full" } });
    await ops().sendToCurrentDevice();
    await ops().sendWithConflictChoice("overwriteExclude");
    expect(useToastStore.getState().toasts).toMatchObject([{ variant: "error", detail: "disk full" }]);
  });

  it("still sends when the date overrides cannot be read", async () => {
    vi.mocked(dateOverrideList).mockRejectedValue(new Error("no backend"));
    await ops().sendToCurrentDevice();
    expect(opsSendToDevice).toHaveBeenCalledTimes(1);
  });
});

describe("a send to all devices, some under a date override", () => {
  const ranges = () => vi.mocked(opsSendToDeviceRange).mock.calls.map(([from, to]) => [from, to]);

  it("asks from the known snapshot before the usual confirm, and again before it sends", async () => {
    expect(ops().askSendAllConflict()).toBe(false);
    await ops().sendToAllDevices();
    expect(opsSendToDeviceRange).not.toHaveBeenCalled();
    expect(ops().isBatchInProgress).toBe(false);
    expect(ops().overrideConflict).toMatchObject({ target: "all", deviceIds: [1, 2, 3, 4] });

    ops().cancelOverrideConflict();
    expect(ops().askSendAllConflict()).toBe(true);
  });

  it("A: the free devices get the server's week and the others keep their line", async () => {
    await ops().sendToAllDevices();
    await ops().sendWithConflictChoice("keepOverrides");

    expect(ranges()).toEqual([[1, 1], [2, 3], [4, 4]]);
    const fridays = vi.mocked(opsSendToDeviceRange).mock.calls.map(([, , days]) => friday(days)?.openMinutes);
    expect(fridays).toEqual([540, 0, 540]);
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("keepOverrides", [2, 3], ["xmas"], SERVER_WEEK);
    expect(ops()).toMatchObject({ isBatchInProgress: false, batchResultMessage: "4/4", batchDone: 4, batchTotal: 4 });
  });

  it("counts the progress of its runs through to the whole range", async () => {
    const second = deferred<ReturnType<typeof ok>[]>();
    vi.mocked(opsSendToDeviceRange)
      .mockResolvedValueOnce([ok(1)])
      .mockReturnValueOnce(second.promise);
    await ops().sendToAllDevices();
    const sending = ops().sendWithConflictChoice("keepOverrides");
    await vi.waitFor(() => expect(opsSendToDeviceRange).toHaveBeenCalledTimes(2));

    ops().applyBatchProgress({ done: 1, total: 2, progress: 50 });
    expect(ops()).toMatchObject({ batchDone: 2, batchTotal: 4 });
    second.resolve([ok(2), ok(3)]);
    await sending;
  });

  it("B: one send of the server's week; only devices that took it leave the override", async () => {
    vi.mocked(opsSendToDeviceRange).mockResolvedValue([ok(1), ok(2, false), ok(3), ok(4)]);
    await ops().sendToAllDevices();
    await ops().sendWithConflictChoice("overwriteExclude");

    expect(ranges()).toEqual([[1, 4]]);
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("overwriteExclude", [3], ["xmas"], SERVER_WEEK);
  });

  it("records what an earlier run did when a later one fails outright", async () => {
    vi.mocked(opsSendToDeviceRange)
      .mockResolvedValueOnce([ok(1)])
      .mockResolvedValueOnce([ok(2), ok(3)])
      .mockRejectedValueOnce(new Error("link lost"));
    await ops().sendToAllDevices();
    await ops().sendWithConflictChoice("keepOverrides");

    expect(dateOverrideResolveConflict).toHaveBeenCalledTimes(1);
    expect(dateOverrideResolveConflict).toHaveBeenCalledWith("keepOverrides", [2, 3], ["xmas"], SERVER_WEEK);
    expect(ops().batchError).toContain("link lost");
  });
});

it("the fixture closes Friday", () => {
  expect(SNAPSHOT.lineView.find((line) => line.deviceId === 2 && line.day === "FRI")?.desired).toEqual(CLOSED);
});
