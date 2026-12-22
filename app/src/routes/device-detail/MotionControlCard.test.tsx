import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MotionControlCard } from "./MotionControlCard";
import { deviceGetFiles } from "@/ipc/device";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device");

const DEVICE = makeDevice({
  id: 3,
  name: "Dino",
  statusMessage: "Stopped",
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
    useDeviceStore.setState({ devices: {}, order: [], lastSeenAt: {}, lastResponseAt: {} });
  });

  it("shows the formatted current/total time and motion state", () => {
    render(<MotionControlCard deviceId={3} device={DEVICE} />);

    expect(screen.getByText("00:30")).toBeInTheDocument();
    expect(screen.getByText("02:00")).toBeInTheDocument();
    expect(screen.getByText("정지")).toBeInTheDocument();
  });

  describe("장치상태 block", () => {
    /** The label and the status word under it — the bar's first block. */
    function statusBlock() {
      const label = screen.getByRole("heading", { level: 2 });
      return { label: label.textContent, word: label.nextElementSibling?.textContent };
    }

    it("labels the block 「장치상태」", () => {
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(statusBlock().label).toBe("장치상태");
    });

    // acc-core `build_status_message` text per firmware PONG state 0x00..0x04.
    it.each([
      ["0x00", "Stopped", "Stopped", "정지"],
      ["0x01", "Playing", "Playing", "재생 중"],
      ["0x02", "Initializing", "Idle", "초기화 중"],
      ["0x03", "Ready", "Idle", "초기화 완료"],
      ["0x04", "Error", "Idle", "오류"],
    ])(
      "shows PONG %s (%s) as its own word, also with the (Virtual) suffix",
      (_code, message, motionState, word) => {
        const { rerender } = render(
          <MotionControlCard
            deviceId={3}
            device={{ ...DEVICE, statusMessage: message, motionState }}
          />,
        );
        expect(statusBlock().word).toBe(word);

        rerender(
          <MotionControlCard
            deviceId={3}
            device={{ ...DEVICE, statusMessage: `${message} (Virtual)`, motionState }}
          />,
        );
        expect(statusBlock().word).toBe(word);
      },
    );

    it("prefers the live device store's state over the detail snapshot", () => {
      useDeviceStore
        .getState()
        .addFoundDevice({ ...DEVICE, statusMessage: "Initializing", motionState: "Idle" });
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(statusBlock().word).toBe("초기화 중");
    });

    it("shows 응답 없음 for a failed ping or a never-pinged device", () => {
      const { rerender } = render(
        <MotionControlCard
          deviceId={3}
          device={{
            ...DEVICE,
            isConnected: false,
            statusMessage: "Disconnected",
            motionState: "Stopped",
          }}
        />,
      );
      expect(statusBlock().word).toBe("응답 없음");

      rerender(
        <MotionControlCard
          deviceId={3}
          device={{ ...DEVICE, isConnected: false, statusMessage: "Unknown", motionState: "Idle" }}
        />,
      );
      expect(statusBlock().word).toBe("응답 없음");
    });

    it.each([
      ["Stopped", "Stopped"],
      ["Playing", "Playing"],
      ["Ready", "Idle"],
      ["Stopped", "Paused"],
    ])("shows 오류 over PONG %s / motion %s when the device has an error", (message, motionState) => {
      render(
        <MotionControlCard
          deviceId={3}
          device={{ ...DEVICE, hasError: true, statusMessage: message, motionState }}
        />,
      );
      expect(statusBlock().word).toBe("오류");
    });

    it("keeps 응답 없음 above 오류, like the header pill", () => {
      render(
        <MotionControlCard
          deviceId={3}
          device={{ ...DEVICE, isConnected: false, hasError: true }}
        />,
      );
      expect(statusBlock().word).toBe("응답 없음");
    });

    it("draws 오류 in the fault colour with an alert icon, and other words plain", () => {
      const { rerender } = render(
        <MotionControlCard deviceId={3} device={{ ...DEVICE, hasError: true }} />,
      );
      const word = () => screen.getByRole("heading", { level: 2 }).nextElementSibling as HTMLElement;
      expect(word().style.color).toBe("var(--tone-fault)");
      expect(word().querySelector("svg.lucide-octagon-alert")).toHaveAttribute("aria-hidden", "true");

      rerender(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(word().style.color).toBe("");
      expect(word().querySelector("svg")).toBeNull();
    });

    it("shows 알 수 없음 for an unknown PONG state, an unrelated message, or no device yet", () => {
      const { rerender } = render(
        <MotionControlCard
          deviceId={3}
          device={{ ...DEVICE, statusMessage: "Unknown (Virtual)", motionState: "Idle" }}
        />,
      );
      expect(statusBlock().word).toBe("알 수 없음");

      rerender(
        <MotionControlCard
          deviceId={3}
          device={{ ...DEVICE, statusMessage: "Loaded 2 file entries." }}
        />,
      );
      expect(statusBlock().word).toBe("알 수 없음");

      rerender(<MotionControlCard deviceId={3} device={null} />);
      expect(statusBlock().word).toBe("알 수 없음");
    });
  });

  describe("status age (N초 전)", () => {
    beforeEach(() => {
      vi.useFakeTimers({ now: 100_000 });
      return () => vi.useRealTimers();
    });

    const age = () => screen.getByTestId("status-age");
    const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));

    it("shows - when this device has never answered", () => {
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(age()).toHaveTextContent(/^-$/);
      tick(5000);
      expect(age()).toHaveTextContent(/^-$/);
    });

    it("sits directly under the status word in small tabular text", () => {
      useDeviceStore.getState().addFoundDevice(DEVICE);
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      const word = screen.getByRole("heading", { level: 2 }).nextElementSibling;
      expect(word?.nextElementSibling).toBe(age());
      expect(age()).toHaveClass("text-2xs", "tabular-nums", "text-muted-foreground");
    });

    it("counts up every second from 0초 전 and resets on a new connected status", () => {
      useDeviceStore.getState().addFoundDevice(DEVICE);
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(age()).toHaveTextContent("0초 전");
      tick(1000);
      expect(age()).toHaveTextContent("1초 전");
      tick(1000);
      expect(age()).toHaveTextContent("2초 전");
      tick(2000);
      expect(age()).toHaveTextContent("4초 전");

      act(() => useDeviceStore.getState().applyDeviceStatus(DEVICE));
      expect(age()).toHaveTextContent("0초 전");
      tick(1000);
      expect(age()).toHaveTextContent("1초 전");
    });

    it("keeps counting through disconnected status events", () => {
      useDeviceStore.getState().addFoundDevice(DEVICE);
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      tick(5000);
      act(() =>
        useDeviceStore
          .getState()
          .applyDeviceStatus({ ...DEVICE, isConnected: false, statusMessage: "Disconnected" }),
      );
      expect(screen.getByText("응답 없음")).toBeInTheDocument();
      expect(age()).toHaveTextContent("5초 전");
      tick(1000);
      expect(age()).toHaveTextContent("6초 전");
      tick(4000);
      act(() =>
        useDeviceStore
          .getState()
          .applyDeviceStatus({ ...DEVICE, isConnected: false, statusMessage: "Disconnected" }),
      );
      expect(age()).toHaveTextContent("10초 전");
    });

    it("stays muted at 30초 전 and turns danger red from 31초 전", () => {
      useDeviceStore.getState().addFoundDevice(DEVICE);
      render(<MotionControlCard deviceId={3} device={DEVICE} />);
      tick(30_000);
      expect(age()).toHaveTextContent("30초 전");
      expect(age()).toHaveClass("text-muted-foreground");
      expect(age()).not.toHaveClass("text-[var(--danger)]");
      tick(1000);
      expect(age()).toHaveTextContent("31초 전");
      expect(age()).toHaveClass("text-[var(--danger)]");
      expect(age()).not.toHaveClass("text-muted-foreground");
      tick(60_000);
      expect(age()).toHaveTextContent("91초 전");
    });

    it("stops its timer on unmount", () => {
      useDeviceStore.getState().addFoundDevice(DEVICE);
      const { unmount } = render(<MotionControlCard deviceId={3} device={DEVICE} />);
      expect(vi.getTimerCount()).toBe(1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });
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

  it("the dashboard card lock does not touch the detail transport bar", () => {
    useDashboardLockStore.getState().lock();
    const { rerender } = render(<MotionControlCard deviceId={3} device={DEVICE} />);

    fireEvent.click(screen.getByRole("button", { name: "재생" }));
    fireEvent.click(screen.getByRole("button", { name: "정지" }));
    rerender(<MotionControlCard deviceId={3} device={{ ...DEVICE, motionState: "Playing" }} />);
    fireEvent.click(screen.getByRole("button", { name: "일시정지" }));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).toHaveBeenCalledWith(3);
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
