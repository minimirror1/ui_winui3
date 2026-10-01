import { beforeEach, describe, expect, it, vi } from "vitest";
import { deviceMoveMotor } from "@/ipc/device";
import type { MotorDto } from "@/ipc/MotorDto";
import { useDeviceDetailStore } from "./deviceDetailStore";

/**
 * Phase 20 — `moveMotor`'s optimistic update must refresh `positionDisplay` too, not just
 * `position`/`anglePosition`, so the grid label does not wait for the next poll.
 */
vi.mock("@/ipc/device", () => ({
  deviceGetMotors: vi.fn(),
  deviceGetMotorState: vi.fn(),
  deviceMoveMotor: vi.fn(),
  deviceMotionCtrl: vi.fn(),
  deviceGetFiles: vi.fn(),
  deviceGetFile: vi.fn(),
  deviceSaveFile: vi.fn(),
  deviceVerifyFile: vi.fn(),
  deviceRelayUnlock: vi.fn(),
  deviceRelayLock: vi.fn(),
  devicePowerCtrl: vi.fn(),
  deviceErrorClear: vi.fn(),
  devicePing: vi.fn(),
}));

const moveMotor = vi.mocked(deviceMoveMotor);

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
