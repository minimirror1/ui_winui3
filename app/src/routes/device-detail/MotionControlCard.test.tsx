import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MotionControlCard } from "./MotionControlCard";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

const DEVICE: DeviceDto = {
  id: 3,
  name: "Dino",
  isConnected: true,
  statusMessage: "Ready",
  motionTotalTimeMs: 120_000,
  motionCurrentTimeMs: 30_000,
  motionState: "Stopped",
  cardStatus: "Ready",
  motionProgress: 30_000 / 120_000,
  powerStatus: "OFF",
  hasError: false,
  motorCount: 2,
  addressHex: "—",
  motionDataCount: 0,
  motionCreatedAt: null,
};

describe("MotionControlCard", () => {
  const playMotion = vi.fn();
  const stopMotion = vi.fn();
  const pauseMotion = vi.fn();
  const repeatPlayMotion = vi.fn();
  const seekMotion = vi.fn();

  beforeEach(() => {
    playMotion.mockClear();
    stopMotion.mockClear();
    pauseMotion.mockClear();
    repeatPlayMotion.mockClear();
    seekMotion.mockClear();
    useDeviceDetailStore.setState({
      playMotion,
      stopMotion,
      pauseMotion,
      repeatPlayMotion,
      seekMotion,
    });
  });

  it("shows the formatted current/total time and motion state", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(screen.getByText("00:00:30")).toBeInTheDocument();
    expect(screen.getByText("00:02:00")).toBeInTheDocument();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  it("calls play/stop/repeat-play with the device id while stopped, pause once playing", () => {
    const { rerender } = render(<MotionControlCard deviceId={3} device={DEVICE} />);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Repeat Play" }));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).toHaveBeenCalledWith(3);
    expect(repeatPlayMotion).toHaveBeenCalledWith(3);

    rerender(<MotionControlCard deviceId={3} device={{ ...DEVICE, motionState: "Playing" }} />);

    expect(screen.queryByRole("button", { name: "Play" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(pauseMotion).toHaveBeenCalledWith(3);
  });

  it("renders Play/Stop using lucide icons while stopped, Pause once playing", () => {
    const { rerender } = render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(
      screen.getByRole("button", { name: "Play" }).querySelector("svg.lucide-play"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop" }).querySelector("svg.lucide-square"),
    ).toBeInTheDocument();

    rerender(<MotionControlCard deviceId={3} device={{ ...DEVICE, motionState: "Playing" }} />);

    expect(
      screen.getByRole("button", { name: "Pause" }).querySelector("svg.lucide-pause"),
    ).toBeInTheDocument();
  });

  it("renders Repeat Play using the lucide Repeat icon, not a hand-ported Unicode glyph", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const repeatPlayButton = screen.getByRole("button", { name: "Repeat Play" });
    expect(repeatPlayButton).not.toHaveTextContent("↻");
    expect(repeatPlayButton.querySelector("svg.lucide-repeat")).toBeInTheDocument();
  });

  it("toggles Repeat's aria-pressed locally, calling repeatPlayMotion only when turning on", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const repeatButton = screen.getByRole("button", { name: "Repeat Play" });

    expect(repeatButton).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(repeatButton);
    expect(repeatButton).toHaveAttribute("aria-pressed", "true");
    expect(repeatPlayMotion).toHaveBeenCalledTimes(1);

    fireEvent.click(repeatButton);
    expect(repeatButton).toHaveAttribute("aria-pressed", "false");
    expect(repeatPlayMotion).toHaveBeenCalledTimes(1);
  });

  it("commits a seek only once the slider is released, not on every drag tick", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const slider = screen.getByLabelText("Motion position");

    fireEvent.change(slider, { target: { value: "45" } });
    expect(seekMotion).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "45" } });
    expect(seekMotion).toHaveBeenCalledWith(3, 45);
  });

  it("commits a seek on a key that moves the thumb (onKeyUp, not onChange)", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const slider = screen.getByLabelText("Motion position");

    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(seekMotion).toHaveBeenCalledWith(3, 30);
  });
});
