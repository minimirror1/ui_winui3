import { beforeEach, describe, expect, it, vi } from "vitest";
import { deviceGetMotors, deviceMoveMotor } from "@/ipc/device";
import type { MotorDto } from "@/ipc/MotorDto";
import { deferred } from "@/test/fixtures";
import { useDeviceDetailStore } from "./deviceDetailStore";

/**
 * Phase 20 — `moveMotor`'s optimistic update must refresh `positionDisplay` too, not just
 * `position`/`anglePosition`, so the grid label does not wait for the next poll.
 */
vi.mock("@/ipc/device");

const moveMotor = vi.mocked(deviceMoveMotor);
const getMotors = vi.mocked(deviceGetMotors);

const DEVICE_ID = 3;

function motor(overrides: Partial<MotorDto> = {}): MotorDto {
  return {
    id: 1,
    groupId: 1,
    subId: 1,
    displayId: "1-1",
    motorType: "DXL",
    status: "Normal",
    isError: false,
    position: 0,
    velocity: 0,
    minAngle: 0,
    maxAngle: 180,
    minRaw: 0,
    maxRaw: 3072,
    anglePosition: 0,
    positionDisplay: "0.0°(0)",
    ...overrides,
  };
}

describe("deviceDetailStore — moveMotor optimistic update", () => {
  beforeEach(() => {
    moveMotor.mockReset();
    useDeviceDetailStore.getState().reset();
    useDeviceDetailStore.setState({ motors: [motor()] });
  });

  it("refreshes positionDisplay alongside position and anglePosition", async () => {
    moveMotor.mockResolvedValue(undefined);

    await useDeviceDetailStore.getState().moveMotor(DEVICE_ID, 1, 2048);

    const updated = useDeviceDetailStore.getState().motors[0];
    expect(updated.position).toBe(2048);
    expect(updated.anglePosition).toBeCloseTo(120, 1);
    expect(updated.positionDisplay).toBe("120.0°(2048)");
  });

  it("keeps the optimistic positionDisplay when the command fails", async () => {
    moveMotor.mockRejectedValue(new Error("not connected"));

    await useDeviceDetailStore.getState().moveMotor(DEVICE_ID, 1, 2048);

    expect(useDeviceDetailStore.getState().motors[0].positionDisplay).toBe("120.0°(2048)");
  });
});

/**
 * `RegisterLoadError` covers motor load failures too, not just the Files tab —
 * `SetMotorsFailure` → `RegisterLoadError("Motors", message)`.
 */
describe("deviceDetailStore — fetchMotors failure registers LastLoadError", () => {
  beforeEach(() => {
    getMotors.mockReset();
    useDeviceDetailStore.getState().reset();
  });

  it("sets motorsStatusMessage and the motors section error as keyed messages", async () => {
    getMotors.mockRejectedValue(new Error("not connected"));

    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);

    const state = useDeviceDetailStore.getState();
    const failure = { key: "DeviceDetail_Motors_LoadFailed", detail: "not connected" };
    expect(state.motorsStatusMessage).toEqual(failure);
    expect(state.motorsLoadError).toEqual(failure);
    expect(state.filesLoadError).toBeNull();
  });

  it("keeps only the latest failure of the section", async () => {
    getMotors.mockRejectedValue(new Error("not connected"));
    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);

    getMotors.mockRejectedValue(new Error("timed out"));
    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);

    expect(useDeviceDetailStore.getState().motorsLoadError?.detail).toBe("timed out");
  });

  it("a successful fetchMotors clears the section error and reports the count", async () => {
    getMotors.mockRejectedValue(new Error("not connected"));
    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);

    getMotors.mockResolvedValue([motor(), motor({ id: 2 })]);
    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);

    const state = useDeviceDetailStore.getState();
    expect(state.motorsLoadError).toBeNull();
    expect(state.motorsStatusMessage).toEqual({
      key: "DeviceDetail_Motors_Loaded",
      params: { count: 2 },
    });
  });

  it("refreshMotors clears the motors section error before loading", async () => {
    getMotors.mockRejectedValue(new Error("not connected"));
    await useDeviceDetailStore.getState().fetchMotors(DEVICE_ID);
    expect(useDeviceDetailStore.getState().motorsLoadError).not.toBeNull();

    const pending = deferred<MotorDto[]>();
    getMotors.mockReturnValue(pending.promise);
    const refreshing = useDeviceDetailStore.getState().refreshMotors(DEVICE_ID);
    expect(useDeviceDetailStore.getState().motorsLoadError).toBeNull();

    pending.resolve([motor()]);
    await refreshing;
    expect(useDeviceDetailStore.getState().motorsLoadError).toBeNull();
  });
});
