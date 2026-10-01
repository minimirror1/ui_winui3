import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MotorGrid } from "./MotorGrid";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import type { MotorDto } from "@/ipc/MotorDto";

const MOTOR: MotorDto = {
  id: 1,
  groupId: 1,
  subId: 1,
  displayId: "1-1",
  motorType: "DXL",
  status: "Normal",
  isError: false,
  position: 2048,
  velocity: 0,
  minAngle: 0,
  maxAngle: 180,
  minRaw: 0,
  maxRaw: 3072,
  anglePosition: 120,
  positionDisplay: "120.0°(2048)",
};

describe("MotorGrid", () => {
  const moveMotor = vi.fn();

  beforeEach(() => {
    moveMotor.mockClear();
    useDeviceDetailStore.setState({
      motors: [MOTOR],
      motorsStatusMessage: "Loaded 1 motors.",
      isMotorPollingEnabled: false,
      motorPollingIntervalMs: 1000,
      moveMotor,
    });
  });

  it("does not call moveMotor while dragging, only on pointer-up", () => {
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 position");

    fireEvent.change(slider, { target: { value: "90" } });
    expect(moveMotor).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "90" } });
    expect(moveMotor).toHaveBeenCalledTimes(1);
  });

  it("commits the raw position mapped from the released angle", () => {
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 position");

    fireEvent.change(slider, { target: { value: "90" } });
    fireEvent.pointerUp(slider, { target: { value: "90" } });

    const [deviceId, motorId, position] = moveMotor.mock.calls[0];
    expect(deviceId).toBe(3);
    expect(motorId).toBe(1);
    expect(position).toBeCloseTo(1536, 1);
  });

  it("does not block a motor in error from moving", () => {
    useDeviceDetailStore.setState({
      motors: [{ ...MOTOR, isError: true, status: "Overload" }],
      moveMotor,
    });
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 position");

    expect(slider).not.toBeDisabled();

    fireEvent.pointerUp(slider, { target: { value: "45" } });
    expect(moveMotor).toHaveBeenCalledTimes(1);
  });
});
