import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MotionControlCard } from "./MotionControlCard";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { MOTION_PAUSE_GLYPH, MOTION_PLAY_GLYPH, MOTION_STOP_GLYPH } from "@/components/SegoeFluentIcon";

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

  it("calls play/stop/pause/repeat-play with the device id", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(screen.getByRole("button", { name: "Repeat Play" }));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).toHaveBeenCalledWith(3);
    expect(pauseMotion).toHaveBeenCalledWith(3);
    expect(repeatPlayMotion).toHaveBeenCalledWith(3);
  });

  it("renders Play/Stop/Pause as Segoe Fluent glyphs", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(screen.getByRole("button", { name: "Play" })).toHaveTextContent(MOTION_PLAY_GLYPH);
    expect(screen.getByRole("button", { name: "Stop" })).toHaveTextContent(MOTION_STOP_GLYPH);
    expect(screen.getByRole("button", { name: "Pause" })).toHaveTextContent(MOTION_PAUSE_GLYPH);
  });

  it("renders Repeat Play as the 3-Path Viewbox icon, not the Unicode glyph", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const repeatPlayButton = screen.getByRole("button", { name: "Repeat Play" });
    expect(repeatPlayButton).not.toHaveTextContent("↻");
    const svg = repeatPlayButton.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(svg?.querySelectorAll("path")).toHaveLength(3);
  });

  it("commits a seek only once the slider is released, not on every drag tick", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const slider = screen.getByLabelText("Motion position");

    fireEvent.change(slider, { target: { value: "45" } });
    expect(seekMotion).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "45" } });
    expect(seekMotion).toHaveBeenCalledWith(3, 45);
  });
});
