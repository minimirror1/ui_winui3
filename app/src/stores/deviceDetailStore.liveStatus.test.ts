import { beforeEach, describe, expect, it, vi } from "vitest";
import { devicePing } from "@/ipc/device";
import { makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "./deviceDetailStore";

vi.mock("@/ipc/device");

const LOADED = makeDevice({ id: 3, motionDataCount: 7, powerStatus: "ON" });

describe("deviceDetailStore.applyLiveStatus", () => {
  beforeEach(async () => {
    useDeviceDetailStore.getState().reset();
    vi.mocked(devicePing).mockResolvedValue(LOADED);
    await useDeviceDetailStore.getState().loadDevice(3);
  });

  it("takes the live status of the loaded device but keeps its motionDataCount", () => {
    const live = makeDevice({
      id: 3,
      isConnected: false,
      hasError: true,
      motionState: "Stopped",
      powerStatus: "OFF",
      motionDataCount: 0,
    });

    useDeviceDetailStore.getState().applyLiveStatus(live);

    expect(useDeviceDetailStore.getState().device).toEqual({ ...live, motionDataCount: 7 });
  });

  it("takes a motion count it did not know yet from the live status", () => {
    useDeviceDetailStore.setState({ device: { ...LOADED, motionDataCount: null } });

    useDeviceDetailStore.getState().applyLiveStatus(LOADED);

    expect(useDeviceDetailStore.getState().device?.motionDataCount).toBe(7);
  });

  it("keeps the same object when the status changes nothing", () => {
    const before = useDeviceDetailStore.getState().device;

    useDeviceDetailStore.getState().applyLiveStatus({ ...LOADED, motionDataCount: 0 });

    expect(useDeviceDetailStore.getState().device).toBe(before);
  });

  it("ignores another device's status", () => {
    useDeviceDetailStore.getState().applyLiveStatus(makeDevice({ id: 4, hasError: true }));

    expect(useDeviceDetailStore.getState().device).toBe(LOADED);
  });

  it("does not bring a device back once the page has left it", () => {
    useDeviceDetailStore.getState().reset();

    useDeviceDetailStore.getState().applyLiveStatus(LOADED);

    expect(useDeviceDetailStore.getState().device).toBeNull();
  });
});
