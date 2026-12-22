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

/** Flip 「모터 수동 조작」 on — the sliders are disabled until then. */
function unlock() {
  fireEvent.click(screen.getByRole("switch", { name: "모터 수동 조작" }));
}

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
    unlock();
    const slider = screen.getByLabelText("1-1 위치");

    fireEvent.change(slider, { target: { value: "90" } });
    expect(moveMotor).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "90" } });
    expect(moveMotor).toHaveBeenCalledTimes(1);
  });

  it("commits the raw position mapped from the released angle", () => {
    render(<MotorGrid deviceId={3} />);
    unlock();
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
    unlock();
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
    expect(okBadge.className).toContain("text-muted-foreground");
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

  it("sets the position value apart from its label, the same way on healthy and error tiles", () => {
    useDeviceDetailStore.setState({
      motors: [
        { ...MOTOR, id: 1, displayId: "1-1", isError: true, status: "Overload" },
        { ...MOTOR, id: 2, displayId: "1-2" },
      ],
      moveMotor,
    });
    render(<MotorGrid deviceId={3} />);

    const values = screen.getAllByText(MOTOR.positionDisplay);
    expect(values).toHaveLength(2);
    for (const value of values) {
      // `leading-none` keeps the row, and so the tile, at its original height.
      expect(value).toHaveClass("text-sm", "font-semibold", "leading-none", "text-foreground");
      expect(value.parentElement).toHaveClass("items-baseline", "text-xs", "text-muted-foreground");
    }
  });

  it("ArrowRight ×3 only previews; Enter sends one move with the previewed angle (N-4)", () => {
    render(<MotorGrid deviceId={3} />);
    unlock();
    const slider = screen.getByLabelText("1-1 위치") as HTMLInputElement;

    // jsdom does not step a range input on keys, so each press is keydown → change → keyup.
    for (const value of ["121", "122", "123"]) {
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      fireEvent.change(slider, { target: { value } });
      fireEvent.keyUp(slider, { key: "ArrowRight" });
    }
    expect(moveMotor).not.toHaveBeenCalled();
    expect(slider.value).toBe("123");

    fireEvent.keyDown(slider, { key: "Enter" });
    expect(moveMotor).toHaveBeenCalledTimes(1);
    const [deviceId, motorId, position] = moveMotor.mock.calls[0];
    expect(deviceId).toBe(3);
    expect(motorId).toBe(1);
    expect(position).toBeCloseTo((123 / 180) * 3072, 1);
  });

  it("ignores Enter auto-repeat and drops an unsent preview on blur", () => {
    render(<MotorGrid deviceId={3} />);
    unlock();
    const slider = screen.getByLabelText("1-1 위치") as HTMLInputElement;

    fireEvent.keyDown(slider, { key: "Enter", repeat: true });
    expect(moveMotor).not.toHaveBeenCalled();

    fireEvent.change(slider, { target: { value: "90" } });
    fireEvent.blur(slider);
    expect(slider.value).toBe("120");
    expect(moveMotor).not.toHaveBeenCalled();
  });

  it("a locked grid sends no move: sliders disabled, pointer-up and Enter ignored (N-4)", () => {
    render(<MotorGrid deviceId={3} />);
    const toggle = screen.getByRole("switch", { name: "모터 수동 조작" });
    const slider = screen.getByLabelText("1-1 위치");

    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(slider).toBeDisabled();
    expect(screen.getByText("켜면 슬라이더로 모터를 움직일 수 있습니다.")).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "90" } });
    fireEvent.pointerUp(slider, { target: { value: "90" } });
    fireEvent.keyDown(slider, { key: "Enter" });
    expect(moveMotor).not.toHaveBeenCalled();

    // Locking again after an unlock disables the sliders once more.
    unlock();
    expect(slider).not.toBeDisabled();
    unlock();
    expect(slider).toBeDisabled();
  });

  it("starts locked again on a fresh mount and for another device id", () => {
    const { unmount } = render(<MotorGrid deviceId={3} />);
    unlock();
    expect(screen.getByLabelText("1-1 위치")).not.toBeDisabled();
    unmount();

    const { rerender } = render(<MotorGrid deviceId={3} />);
    expect(screen.getByLabelText("1-1 위치")).toBeDisabled();

    unlock();
    rerender(<MotorGrid deviceId={4} />);
    expect(screen.getByLabelText("1-1 위치")).toBeDisabled();
    expect(screen.getByRole("switch", { name: "모터 수동 조작" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("shows the localized cause on an error tile, not on a healthy one (N-5)", () => {
    useDeviceDetailStore.setState({
      motors: [
        { ...MOTOR, id: 1, displayId: "1-1", isError: true, status: "Overload" },
        { ...MOTOR, id: 2, displayId: "1-2", isError: true, status: "Disconnected" },
        { ...MOTOR, id: 3, displayId: "1-3", isError: true, status: "Weird" },
        { ...MOTOR, id: 4, displayId: "1-4" },
      ],
      moveMotor,
    });
    render(<MotorGrid deviceId={3} />);

    expect(screen.getByText("원인: 과부하")).toBeInTheDocument();
    expect(screen.getByText("원인: 연결 끊김")).toBeInTheDocument();
    expect(screen.getByText("원인: 알 수 없음")).toBeInTheDocument();
    expect(screen.getAllByText(/^원인:/)).toHaveLength(3);
    expect(screen.queryByText(/Overload|Disconnected|Weird/)).toBeNull();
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
