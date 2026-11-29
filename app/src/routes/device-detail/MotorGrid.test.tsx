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
      motorsStatusMessage: { key: "DeviceDetail_Motors_Loaded", params: { count: 1 } },
      isMotorPollingEnabled: false,
      motorPollingIntervalMs: 1000,
      moveMotor,
    });
  });

  it("does not call moveMotor while dragging, only on pointer-up", () => {
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 위치");

    fireEvent.change(slider, { target: { value: "90" } });
    expect(moveMotor).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "90" } });
    expect(moveMotor).toHaveBeenCalledTimes(1);
  });

  it("commits the raw position mapped from the released angle", () => {
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 위치");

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
    const slider = screen.getByLabelText("1-1 위치");

    expect(slider).not.toBeDisabled();

    fireEvent.pointerUp(slider, { target: { value: "45" } });
    expect(moveMotor).toHaveBeenCalledTimes(1);
  });

  it("healthy motors are neutral (no fill, no green); errors keep --conn-motor-error + an alert icon (MotorErrorBrush parity, q10-c4-4)", () => {
    const { rerender } = render(<MotorGrid deviceId={3} />);

    const stripe = () =>
      screen.getByText("1-1").closest(".flex.overflow-hidden")!.firstElementChild as HTMLElement;
    // jsdom's toHaveStyle does not reliably match the keyword `transparent`; assert the
    // inline style string the same way CompareDialog/DevicePane Phase 30 tests do.
    expect(stripe().style.backgroundColor).toBe("transparent");
    const okBadge = screen.getByText("정상");
    expect(okBadge.className).not.toMatch(/bg-green-600/);
    expect(okBadge.dataset.tone).toBe("neutral");
    expect(okBadge.style.backgroundColor).toBe("");
    expect(okBadge.style.color).toBe("");
    expect(okBadge.className).toContain("text-[hsl(var(--muted-foreground))]");
    expect(okBadge.querySelector("svg")).toBeNull();

    useDeviceDetailStore.setState({
      motors: [{ ...MOTOR, isError: true, status: "Overload" }],
      moveMotor,
    });
    rerender(<MotorGrid deviceId={3} />);

    expect(stripe().style.backgroundColor).toBe("var(--conn-motor-error)");
    const errorBadge = screen.getByText("오류");
    expect(errorBadge.style.backgroundColor).toBe("var(--conn-motor-error)");
    expect(errorBadge.dataset.tone).toBe("fault");
    expect(errorBadge.querySelector(".lucide-triangle-alert")).not.toBeNull();
    expect(errorBadge.className).not.toMatch(/bg-red-500/);
    expect(stripe().className).not.toMatch(/bg-red-500/);
  });

  it("shows a motor-id icon beside displayId (DeviceDetailPage.xaml:428 FontIcon E966 parity)", () => {
    render(<MotorGrid deviceId={3} />);

    const displayId = screen.getByText("1-1");
    expect(displayId.parentElement?.querySelector("svg.lucide-hash")).toBeInTheDocument();
    expect(displayId).toHaveTextContent("1-1");
  });

  it("commits a position on a key that moves the thumb (onKeyUp)", () => {
    render(<MotorGrid deviceId={3} />);
    const slider = screen.getByLabelText("1-1 위치");

    fireEvent.keyUp(slider, { key: "ArrowRight" });

    expect(moveMotor).toHaveBeenCalledTimes(1);
    const [deviceId, motorId] = moveMotor.mock.calls[0];
    expect(deviceId).toBe(3);
    expect(motorId).toBe(1);
  });

  it("renders error tiles first, ahead of healthy ones", () => {
    useDeviceDetailStore.setState({
      motors: [MOTOR, { ...MOTOR, id: 2, displayId: "1-2", isError: true }],
      moveMotor,
    });
    render(<MotorGrid deviceId={3} />);

    const labels = screen.getAllByText(/^1-[12]$/).map((el) => el.textContent);
    expect(labels.indexOf("1-2")).toBeLessThan(labels.indexOf("1-1"));
  });
});
