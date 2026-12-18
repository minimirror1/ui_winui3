import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deviceGetFiles,
  deviceGetMotors,
  deviceMotionCtrl,
  devicePing,
  deviceRelayUnlock,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { FileListingDto } from "@/ipc/FileListingDto";
import type { MotorDto } from "@/ipc/MotorDto";
import type { RelayLockDto } from "@/ipc/RelayLockDto";
import { deferred, makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "./deviceDetailStore";
import { useDeviceStore } from "./deviceStore";

vi.mock("@/ipc/device");

const ping = vi.mocked(devicePing);
const getFiles = vi.mocked(deviceGetFiles);
const getMotors = vi.mocked(deviceGetMotors);
const relayUnlock = vi.mocked(deviceRelayUnlock);

const store = () => useDeviceDetailStore.getState();

function entry(path: string): FileEntryDto {
  return { name: path.slice(1), path, isDirectory: false, parentIndex: -1, size: 1 };
}

function listing(entries: FileEntryDto[]): FileListingDto {
  return {
    success: true,
    entries,
    statusMessage: `Loaded ${entries.length} file entries.`,
    errorDetail: "",
    motionDataCount: entries.length,
  };
}

/** What `DeviceDetailPage` does on ◀/▶: its effect cleanup resets, the next one loads. */
function switchDevice() {
  store().reset();
}

/**
 * B9: after ◀/▶ the previous device's answers may still be in flight. Whatever order they come
 * back in, the store must end up describing the device now on screen.
 */
describe("deviceDetailStore — device switch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store().reset();
  });

  afterEach(() => {
    store().reset();
  });

  it("drops device 1's late ping and file listing once device 2 has loaded", async () => {
    const ping1 = deferred<DeviceDto | null>();
    const files1 = deferred<FileListingDto>();
    ping.mockImplementation((id) =>
      id === 1 ? ping1.promise : Promise.resolve(makeDevice({ id: 2, name: "Two" })),
    );
    getFiles.mockImplementation((id) =>
      id === 1 ? files1.promise : Promise.resolve(listing([entry("/two.txt")])),
    );

    const load1 = store().loadDevice(1);
    const fetch1 = store().fetchFiles(1);

    switchDevice();
    await store().loadDevice(2);
    await store().fetchFiles(2);

    // Device 1 answers late: "not found" and its own listing.
    ping1.resolve(null);
    files1.resolve(listing([entry("/one.txt")]));
    await load1;
    await fetch1;

    expect(store().device?.id).toBe(2);
    expect(store().device?.name).toBe("Two");
    expect(store().deviceLoadError).toBeNull();
    expect(store().filesLoadError).toBeNull();
    expect(store().files.map((f) => f.path)).toEqual(["/two.txt"]);
    expect(store().device?.motionDataCount).toBe(1);
  });

  it("drops device 1's late failures too", async () => {
    const ping1 = deferred<DeviceDto | null>();
    const files1 = deferred<FileListingDto>();
    ping.mockImplementation((id) =>
      id === 1 ? ping1.promise : Promise.resolve(makeDevice({ id: 2 })),
    );
    getFiles.mockImplementation((id) =>
      id === 1 ? files1.promise : Promise.resolve(listing([entry("/two.txt")])),
    );

    const load1 = store().loadDevice(1);
    const fetch1 = store().fetchFiles(1);
    switchDevice();
    await store().loadDevice(2);
    await store().fetchFiles(2);

    ping1.reject(new Error("device 1 timeout"));
    files1.reject(new Error("device 1 timeout"));
    await load1;
    await fetch1;

    expect(store().deviceLoadError).toBeNull();
    expect(store().filesLoadError).toBeNull();
    expect(store().filesStatusMessage).toEqual({
      key: "DeviceDetail_Files_Loaded",
      params: { count: 1 },
    });
    expect(store().isLoading).toBe(false);
    expect(store().isListLoading).toBe(false);
  });

  it("drops device 1's late motor snapshot", async () => {
    const motors1 = deferred<MotorDto[]>();
    getMotors.mockImplementation((id) => (id === 1 ? motors1.promise : Promise.resolve([])));

    const fetch1 = store().fetchMotors(1);
    switchDevice();
    await store().fetchMotors(2);

    motors1.resolve([{ id: 7 } as MotorDto]);
    await fetch1;

    expect(store().motors).toEqual([]);
    expect(store().motorsStatusMessage).toEqual({ key: "DeviceDetail_Motors_Empty" });
  });

  it("does not show device 2's relay as unlocked because device 1's unlock answered late", async () => {
    const unlock1 = deferred<RelayLockDto>();
    relayUnlock.mockReturnValueOnce(unlock1.promise);

    const pending = store().unlockRelay(1);
    switchDevice();
    unlock1.resolve({ isUnlocked: true, secondsRemaining: 15 });
    await pending;

    expect(store().isRelayUnlocked).toBe(false);
    expect(store().relayAutoLockDeadlineMs).toBeNull();
  });

  it("leaves the same-device flow unchanged: in-order answers all land", async () => {
    const ping3 = deferred<DeviceDto | null>();
    ping.mockReturnValueOnce(ping3.promise);
    getFiles.mockResolvedValueOnce(listing([entry("/a.txt"), entry("/b.txt")]));

    const load = store().loadDevice(3);
    ping3.resolve(makeDevice({ id: 3, name: "Three" }));
    await load;
    await store().fetchFiles(3);

    expect(store().device?.name).toBe("Three");
    expect(store().device?.motionDataCount).toBe(2);
    expect(store().files).toHaveLength(2);
    expect(store().deviceLoadError).toBeNull();
    expect(store().filesLoadError).toBeNull();
  });
});

/** The transport bar's "N초 전" counts from any real answer, including the detail page's own pings. */
describe("deviceDetailStore — detail pings stamp deviceStore.lastResponseAt", () => {
  const motionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    vi.clearAllMocks();
    store().reset();
    useDeviceStore.setState({ lastResponseAt: {} });
  });

  it("loadDevice and a motion re-ping stamp a connected answer, even after the user moved on", async () => {
    const ping1 = deferred<DeviceDto | null>();
    ping.mockReturnValueOnce(ping1.promise);
    const load = store().loadDevice(1);
    switchDevice();
    ping1.resolve(makeDevice({ id: 1, isConnected: true }));
    await load;
    expect(useDeviceStore.getState().lastResponseAt[1]).toBeTypeOf("number");

    motionCtrl.mockResolvedValueOnce(makeDevice({ id: 4, isConnected: true }));
    await store().playMotion(4);
    expect(useDeviceStore.getState().lastResponseAt[4]).toBeTypeOf("number");
  });

  it("ignores a disconnected or missing answer", async () => {
    ping.mockResolvedValueOnce(makeDevice({ id: 1, isConnected: false }));
    await store().loadDevice(1);
    ping.mockResolvedValueOnce(null);
    await store().loadDevice(2);
    expect(useDeviceStore.getState().lastResponseAt).toEqual({});
  });
});
