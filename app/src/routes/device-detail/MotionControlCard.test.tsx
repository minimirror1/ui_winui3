import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MotionControlCard } from "./MotionControlCard";
import { deviceGetFiles } from "@/ipc/device";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device");

const DEVICE = makeDevice({
  id: 3,
  name: "Dino",
  statusMessage: "Ready",
  motionTotalTimeMs: 120_000,
  motionCurrentTimeMs: 30_000,
  motionState: "Stopped",
  cardStatus: "Ready",
  motionProgress: 30_000 / 120_000,
  motorCount: 2,
});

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
    useDeviceStore.setState({ devices: {}, order: [], lastSeenAt: {} });
  });

  it("shows the formatted current/total time and motion state", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(screen.getByText("00:30")).toBeInTheDocument();
    expect(screen.getByText("02:00")).toBeInTheDocument();
    expect(screen.getByText("정지")).toBeInTheDocument();
  });

  it("draws Stop / Play / Repeat as equal 40px icon buttons with only Play/Pause filled", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const stop = screen.getByRole("button", { name: "정지" });
    const play = screen.getByRole("button", { name: "재생" });
    const repeat = screen.getByRole("button", { name: "반복 재생" });
    for (const button of [stop, play, repeat]) expect(button).toHaveClass("h-10", "w-10");
    expect(play).toHaveClass("bg-primary");
    expect(stop).not.toHaveClass("bg-primary");
    expect(stop.className).not.toMatch(/bg-\[var\(--danger\)\]/);
    expect(repeat).not.toHaveClass("bg-primary");
  });

  it("shows Repeat's pressed state with the --primary-subtle tint", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const repeat = screen.getByRole("button", { name: "반복 재생" });
    expect(repeat).toHaveAttribute("aria-pressed", "false");
    expect(repeat).toHaveClass("aria-pressed:bg-primary-subtle", "aria-pressed:text-primary");
    fireEvent.click(repeat);
    expect(repeat).toHaveAttribute("aria-pressed", "true");
  });

  it("puts the current and total time either side of the slider, in tabular figures", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const slider = screen.getByLabelText("모션 위치");
    const row = slider.parentElement as HTMLElement;
    expect(row).toHaveClass("tabular-nums");
    expect(slider.previousElementSibling).toHaveTextContent("00:30");
    expect(slider.nextElementSibling).toHaveTextContent("02:00");
  });

  it("calls play/stop/repeat-play with the device id while stopped, pause once playing", () => {
    const { rerender } = render(<MotionControlCard deviceId={3} device={DEVICE} />);

    fireEvent.click(screen.getByRole("button", { name: "재생" }));
    fireEvent.click(screen.getByRole("button", { name: "정지" }));
    fireEvent.click(screen.getByRole("button", { name: "반복 재생" }));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).toHaveBeenCalledWith(3);
    expect(repeatPlayMotion).toHaveBeenCalledWith(3);

    rerender(<MotionControlCard deviceId={3} device={{ ...DEVICE, motionState: "Playing" }} />);

    expect(screen.queryByRole("button", { name: "재생" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "일시정지" }));
    expect(pauseMotion).toHaveBeenCalledWith(3);
  });

  it("renders Play/Stop using lucide icons while stopped, Pause once playing", () => {
    const { rerender } = render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(
      screen.getByRole("button", { name: "재생" }).querySelector("svg.lucide-play"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "정지" }).querySelector("svg.lucide-square"),
    ).toBeInTheDocument();

    rerender(<MotionControlCard deviceId={3} device={{ ...DEVICE, motionState: "Playing" }} />);

    expect(
      screen.getByRole("button", { name: "일시정지" }).querySelector("svg.lucide-pause"),
    ).toBeInTheDocument();
  });

  it("renders Repeat Play using the lucide Repeat icon, not a hand-ported Unicode glyph", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    const repeatPlayButton = screen.getByRole("button", { name: "반복 재생" });
    expect(repeatPlayButton).not.toHaveTextContent("↻");
    expect(repeatPlayButton.querySelector("svg.lucide-repeat")).toBeInTheDocument();
  });

  it("toggles Repeat's aria-pressed locally, calling repeatPlayMotion only when turning on", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const repeatButton = screen.getByRole("button", { name: "반복 재생" });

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
    const slider = screen.getByLabelText("모션 위치");

    fireEvent.change(slider, { target: { value: "45" } });
    expect(seekMotion).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider, { target: { value: "45" } });
    expect(seekMotion).toHaveBeenCalledWith(3, 45);
  });

  it("commits a seek on a key that moves the thumb (onKeyUp, not onChange)", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);
    const slider = screen.getByLabelText("모션 위치");

    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(seekMotion).toHaveBeenCalledWith(3, 30);
  });

  describe("time source and seek availability (V3)", () => {
    const PLAYING = makeDevice({
      id: 3,
      motionState: "Playing",
      motionCurrentTimeMs: 72_000,
      motionTotalTimeMs: 180_000,
      motionProgress: 0.4,
    });

    /** The current/total pair as the transport bar shows it. */
    function timeline() {
      const slider = screen.getByLabelText("모션 위치");
      const labels = slider.parentElement!.querySelectorAll("span");
      return { slider, text: `${labels[0].textContent} / ${labels[1].textContent}` };
    }

    it("keeps the device's total after the file listing loads, so the slider can seek", async () => {
      vi.mocked(deviceGetFiles).mockResolvedValueOnce({
        success: true,
        entries: [],
        statusMessage: "Loaded 0 file entries.",
        errorDetail: "",
        motionDataCount: 42,
      });
      useDeviceDetailStore.setState({ device: PLAYING });
      await act(() => useDeviceDetailStore.getState().fetchFiles(3));

      const device = useDeviceDetailStore.getState().device;
      expect(device?.motionDataCount).toBe(42);
      render(<MotionControlCard deviceId={3} device={device} />);

      const { slider, text } = timeline();
      expect(text).toBe("01:12 / 03:00");
      expect(slider).toHaveAttribute("max", "180");
      expect(slider).not.toHaveAttribute("aria-disabled");
      expect(screen.getByRole("button", { name: "일시정지" })).toBeInTheDocument();
    });

    it("follows device://status-changed through the live device store, not the stale snapshot", () => {
      useDeviceStore.getState().addFoundDevice(PLAYING);
      render(<MotionControlCard deviceId={3} device={{ ...PLAYING, motionCurrentTimeMs: 0 }} />);
      expect(timeline().text).toBe("01:12 / 03:00");

      act(() => {
        useDeviceStore.getState().applyDeviceStatus({
          ...PLAYING,
          motionCurrentTimeMs: 90_000,
          motionState: "Paused",
        });
      });

      const { slider, text } = timeline();
      expect(text).toBe("01:30 / 03:00");
      expect(slider).toHaveValue("90");
      expect(screen.getByText("일시정지")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "재생" })).toBeInTheDocument();
    });

    it("keeps a drag in progress when a status event lands mid-drag", () => {
      useDeviceStore.getState().addFoundDevice(PLAYING);
      render(<MotionControlCard deviceId={3} device={PLAYING} />);
      const { slider } = timeline();

      fireEvent.pointerDown(slider);
      fireEvent.change(slider, { target: { value: "150" } });
      act(() => {
        useDeviceStore.getState().applyDeviceStatus({ ...PLAYING, motionCurrentTimeMs: 73_000 });
      });
      expect(slider).toHaveValue("150");

      fireEvent.pointerUp(slider, { target: { value: "150" } });
      expect(seekMotion).toHaveBeenCalledWith(3, 150);
    });

    it("disables the slider with an explanation while the total is 0, and never seeks", () => {
      render(
        <MotionControlCard deviceId={3} device={{ ...PLAYING, motionTotalTimeMs: 0 }} />,
      );
      const { slider } = timeline();

      expect(slider).toHaveAttribute("aria-disabled", "true");
      expect(slider).toHaveAttribute("title", "재생 길이를 아직 받지 못해서 위치를 옮길 수 없습니다.");
      expect(slider).not.toHaveAttribute("max", "0");

      // The press and the arrow keys are refused (`fireEvent` returns false when prevented)…
      expect(fireEvent.pointerDown(slider)).toBe(false);
      expect(fireEvent.mouseDown(slider)).toBe(false);
      expect(fireEvent.keyDown(slider, { key: "ArrowRight" })).toBe(false);
      // …and nothing that does get through reaches the device.
      fireEvent.change(slider, { target: { value: "20" } });
      fireEvent.pointerUp(slider, { target: { value: "20" } });
      fireEvent.keyUp(slider, { key: "ArrowRight" });
      expect(seekMotion).not.toHaveBeenCalled();
    });
  });
});
