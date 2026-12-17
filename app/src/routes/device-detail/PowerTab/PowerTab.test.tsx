import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  deviceErrorClear,
  devicePowerCtrl,
  deviceRelayLock,
  deviceRelayUnlock,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { PowerTab } from "./PowerTab";

/**
 * **안전 기능 전용 회귀 테스트** (`docs/migration-plan.md` R3). 슬라이드 해제 → 조작 가능 →
 * 15초 자동 재잠금, 그리고 잠겨 있거나 릴레이 상태가 맞지 않으면 버튼이 눌리지 않는다.
 */
vi.mock("@/ipc/device");

const relayUnlock = vi.mocked(deviceRelayUnlock);
const relayLock = vi.mocked(deviceRelayLock);
const powerCtrl = vi.mocked(devicePowerCtrl);
const errorClear = vi.mocked(deviceErrorClear);

const DEVICE_ID = 3;
const TRACK_WIDTH = 320;

const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

function device(overrides: Partial<DeviceDto> = {}): DeviceDto {
  return makeDevice({
    id: DEVICE_ID,
    name: `Device ${DEVICE_ID}`,
    statusMessage: "Stopped",
    motionState: "Stopped",
    cardStatus: "Ready",
    motorCount: 3,
    ...overrides,
  });
}

const powerOn = () => screen.getByRole("button", { name: "전원 인가 (ON)" });
const powerOff = () => screen.getByRole("button", { name: "전원 차단 (OFF)" });

/** The safety-control icon box beside the lock title (not the SlideToUnlock thumb). */
const lockIconBox = () =>
  document.querySelector('[class*="relay-icon-bg"]') as HTMLElement;

/** A completed slide gesture on the unlock control. */
async function slideToUnlock() {
  const thumb = screen.getByRole("slider");
  await act(async () => {
    fireEvent.pointerDown(thumb, { pointerId: 1, clientX: 0 });
    fireEvent.pointerMove(thumb, { pointerId: 1, clientX: TRACK_WIDTH });
    fireEvent.pointerUp(thumb, { pointerId: 1, clientX: TRACK_WIDTH });
  });
}

describe("PowerTab", () => {
  beforeEach(() => {
    relayUnlock.mockReset();
    relayLock.mockReset();
    powerCtrl.mockReset();
    errorClear.mockReset();
    relayUnlock.mockResolvedValue({ isUnlocked: true, secondsRemaining: 15 });
    relayLock.mockResolvedValue({ isUnlocked: false, secondsRemaining: 0 });
    useDeviceDetailStore.getState().reset();
    useDeviceDetailStore.setState({ device: device() });

    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      return {
        x: 0,
        y: 0,
        width: TRACK_WIDTH,
        height: 56,
        top: 0,
        left: 0,
        right: TRACK_WIDTH,
        bottom: 56,
        toJSON: () => ({}),
      } as DOMRect;
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    // `act` 로 감싸는 이유: 이 훅은 RTL 의 자동 cleanup 보다 먼저 돌아서, 아직 마운트된
    // 트리를 다시 그리게 만든다.
    act(() => useDeviceDetailStore.getState().reset());
  });

  it("opens locked, with both relay buttons disabled", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    expect(screen.getByText("● 안전 잠금")).toBeInTheDocument();
    expect(powerOn()).toBeDisabled();
    expect(powerOff()).toBeDisabled();
  });

  it("hides the four metric cells — the protocol reports no voltage/current/power/cycles", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    for (const label of ["전압", "전류", "전력", "사이클"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument();
    }
  });

  it("enables only the ON button after a slide unlock, and sends POWER_CTRL on click", async () => {
    powerCtrl.mockResolvedValue({
      success: true,
      errorDetail: "",
      device: device({ powerStatus: "ON" }),
      relay: { isUnlocked: true, secondsRemaining: 15 },
    });
    render(<PowerTab deviceId={DEVICE_ID} />);

    await slideToUnlock();

    expect(relayUnlock).toHaveBeenCalledWith(DEVICE_ID);
    expect(screen.getByText("● 제어 활성화")).toBeInTheDocument();
    // `CanSetPowerOn` = unlocked && relay OFF; `CanSetPowerOff` needs it ON.
    expect(powerOn()).toBeEnabled();
    expect(powerOff()).toBeDisabled();

    await act(async () => {
      fireEvent.click(powerOn());
    });

    expect(powerCtrl).toHaveBeenCalledWith(DEVICE_ID, "On");
    // The device now reads ON, so the pair swaps over.
    expect(powerOn()).toBeDisabled();
    expect(powerOff()).toBeEnabled();
  });

  it("re-locks automatically 15 seconds after the unlock", async () => {
    render(<PowerTab deviceId={DEVICE_ID} />);
    await slideToUnlock();

    expect(screen.getByText("15초 후 자동 잠금")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText("5초 후 자동 잠금")).toBeInTheDocument();
    expect(powerOn()).toBeEnabled();

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByText("● 안전 잠금")).toBeInTheDocument();
    expect(powerOn()).toBeDisabled();
    expect(powerOff()).toBeDisabled();
    expect(relayLock).toHaveBeenCalledWith(DEVICE_ID);
  });

  it("re-locks when the tab is left", async () => {
    const { unmount } = render(<PowerTab deviceId={DEVICE_ID} />);
    await slideToUnlock();

    unmount();

    expect(relayLock).toHaveBeenCalledWith(DEVICE_ID);
    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("shows the refusal and locks when the backend declines the command", async () => {
    powerCtrl.mockResolvedValue({
      success: false,
      errorDetail: "릴레이 잠금이 해제되어 있지 않아 전원 제어를 거부했습니다.",
      device: null,
      relay: { isUnlocked: false, secondsRemaining: 0 },
    });
    render(<PowerTab deviceId={DEVICE_ID} />);
    await slideToUnlock();

    await act(async () => {
      fireEvent.click(powerOn());
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("릴레이 잠금이 풀려 있지 않아");
    expect(alert.className).toMatch(/text-\[var\(--conn-critical\)\]/);
    expect(alert.className).not.toMatch(/text-red-500/);
    expect(screen.getByText("● 안전 잠금")).toBeInTheDocument();
    expect(powerOn()).toBeDisabled();
  });

  it("words the refusal in Korean and keeps the raw backend detail beside it", async () => {
    powerCtrl.mockResolvedValue({
      success: false,
      errorDetail: "relay window closed",
      device: null,
      relay: { isUnlocked: false, secondsRemaining: 0 },
    });
    render(<PowerTab deviceId={DEVICE_ID} />);
    await slideToUnlock();

    await act(async () => {
      fireEvent.click(powerOn());
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "릴레이 잠금이 풀려 있지 않아 전원을 바꾸지 않았습니다. 슬라이드로 잠금을 푼 뒤 15초 안에 눌러 주십시오.",
    );
    // The backend's fixed English refusal sentence is not repeated next to the Korean one.
    expect(alert.textContent).not.toMatch(/relay window closed|Power control|refused/);
  });

  it("labels the relay hero 주전원 in Korean", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    expect(screen.getByText("주전원")).toBeInTheDocument();
    expect(screen.queryByText("Main Power")).not.toBeInTheDocument();
  });

  it("colors the hero status text neutral when ON and offline grey when OFF, never alarm red (q10-c4-4)", () => {
    const { rerender } = render(<PowerTab deviceId={DEVICE_ID} />);

    const statusText = screen.getByText("전원 OFF");
    expect(statusText.style.color).toBe("var(--tone-offline)");
    expect(statusText.className).not.toMatch(/text-red-500|text-muted-foreground\b/);

    act(() => {
      useDeviceDetailStore.setState({ device: device({ powerStatus: "ON" }) });
    });
    rerender(<PowerTab deviceId={DEVICE_ID} />);
    const onText = screen.getByText("전원 ON");
    expect(onText.style.color).toBe("hsl(var(--foreground))");
    expect(onText.className).not.toMatch(/text-red-500/);
  });

  it("ko render shows no raw backend Ready/ON/OFF: hero uses the DeviceCard power word, no 부하/상태 row (V2)", () => {
    useDeviceDetailStore.setState({
      device: device({ powerStatus: "ON", statusMessage: "Ready (Virtual)", cardStatus: "Ready" }),
    });
    const { container } = render(<PowerTab deviceId={DEVICE_ID} />);

    const hero = screen.getByText("전원 ON");
    expect(hero.tagName).toBe("P");
    expect(container.textContent).not.toMatch(/Ready/);
    expect(screen.queryByText("ON")).toBeNull();
    expect(screen.queryByText("OFF")).toBeNull();
    expect(screen.queryByText("부하")).toBeNull();
    expect(screen.queryByText("상태")).toBeNull();
    // The hero is the only element carrying the power state word.
    expect(screen.getAllByText(/^전원 (ON|OFF)$/)).toEqual([hero]);
  });

  it("colors the unlocked badge text and icon border with --conn-success/--conn-neutral (BoolToRelayLockBrush parity)", async () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    const lockedBadge = screen.getByText("● 안전 잠금");
    expect(lockedBadge.className).not.toMatch(/text-emerald-600/);

    await slideToUnlock();

    const unlockedBadge = screen.getByText("● 제어 활성화");
    expect(unlockedBadge).toHaveStyle({ color: "var(--conn-success)" });
    expect(unlockedBadge.className).not.toMatch(/text-emerald-600/);
  });

  it("colors the lock icon/title with relay text tokens (page-local ThemeResource parity)", async () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    // SlideToUnlock's thumb also renders the glyph — pick the PowerTab icon box (aria-hidden),
    // walking up from the glyph's own span since the color lives on that box, not the span.
    const lockedIcon = lockIconBox();
    expect(lockedIcon.querySelector("svg.lucide-lock")).not.toBeNull();
    const lockedTitle = screen.getByText("안전 잠금 (기본값)");
    expect(lockedIcon.style.color).toBe("var(--relay-secondary-text)");
    expect(lockedTitle.style.color).toBe("var(--relay-primary-text)");
    expect(lockedIcon.className).not.toMatch(/text-emerald-600/);
    expect(lockedTitle.className).not.toMatch(/text-emerald-600/);

    await slideToUnlock();

    const unlockedIcon = lockIconBox();
    expect(unlockedIcon.querySelector("svg.lucide-lock-open")).not.toBeNull();
    // SlideToUnlock status span also shows this string — pick the PowerTab title <p>.
    const unlockedTitle = screen
      .getAllByText("릴레이 제어 가능")
      .find((el) => el.tagName === "P" && el.className.includes("font-semibold")) as HTMLElement;
    expect(unlockedIcon.style.color).toBe("var(--relay-unlocked-text)");
    expect(unlockedTitle.style.color).toBe("var(--relay-unlocked-text)");
    expect(unlockedIcon.className).not.toMatch(/text-emerald-600|dark:text-emerald-400/);
    expect(unlockedTitle.className).not.toMatch(/text-emerald-600|dark:text-emerald-400/);
  });

  it("gives the safety icon box the relay-icon-bg token, leaving other muted surfaces alone (RelayControlIconBackgroundBrush parity)", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    const iconBox = lockIconBox();
    expect(iconBox).toHaveAttribute("aria-hidden", "true");
    expect(iconBox.className).toMatch(/bg-\[var\(--relay-icon-bg\)\]/);
    expect(iconBox.className).not.toMatch(/\bbg-muted(?![\w-])/);

    // The error-status box is a different muted surface on this tab — it must not pick up
    // the new relay-icon-bg token.
    const errorBox = screen.getByText("에러 상태").closest('[class*="rounded-lg"]') as HTMLElement;
    expect(errorBox.className).toMatch(/\bbg-muted(?![\w-])/);
    expect(errorBox.className).not.toMatch(/relay-icon-bg/);
  });

  it("colors the error ellipse neutral when healthy and --conn-critical on error (q10-c4-4)", async () => {
    const { container, rerender } = render(<PowerTab deviceId={DEVICE_ID} />);

    const ellipse = container.querySelector(
      'span[aria-hidden="true"].shrink-0.rounded-full',
    ) as HTMLElement;
    expect(ellipse.style.backgroundColor).toBe("var(--tone-neutral)");
    expect(ellipse.className).not.toMatch(/bg-emerald-500|bg-red-500/);

    await act(async () => {
      useDeviceDetailStore.setState({ device: device({ hasError: true }) });
    });
    rerender(<PowerTab deviceId={DEVICE_ID} />);

    const errorEllipse = container.querySelector(
      'span[aria-hidden="true"].shrink-0.rounded-full',
    ) as HTMLElement;
    expect(errorEllipse.style.backgroundColor).toBe("var(--conn-critical)");
    expect(errorEllipse.className).not.toMatch(/bg-emerald-500|bg-red-500/);
  });

  it("colors the Power ON/OFF buttons with relay power tokens (page-local ThemeResource parity)", async () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    expect(powerOff().style.backgroundColor).toBe("var(--relay-power-off-bg)");
    expect(powerOff().style.color).toBe("var(--relay-power-off-fg)");
    expect(powerOff().style.borderColor).toBe("var(--relay-power-off-border)");
    expect(powerOff().className).not.toMatch(
      /border-red-300|text-red-700|hover:bg-red-50|dark:border-red-500|dark:text-red-300|dark:hover:bg-red-500/,
    );

    expect(powerOn().style.backgroundColor).toBe("var(--relay-power-on-bg)");
    expect(powerOn().style.color).toBe("var(--relay-power-on-fg)");
    expect(powerOn().style.borderColor).toBe("var(--relay-power-on-border)");
    expect(powerOn().className).not.toMatch(
      /border-emerald-300|text-emerald-700|hover:bg-emerald-50|dark:border-emerald-500|dark:text-emerald-300|dark:hover:bg-emerald-500/,
    );

    await slideToUnlock();

    // Still the same tokens once enabled/disabled swap — disabled opacity doesn't touch color.
    expect(powerOn().style.backgroundColor).toBe("var(--relay-power-on-bg)");
    expect(powerOff().style.backgroundColor).toBe("var(--relay-power-off-bg)");
  });

  it("carries the PointerOver/Pressed hover classes for the Power ON/OFF buttons (Button.Resources parity)", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    // jsdom doesn't apply stylesheets, so `:hover`/`:active` can't be asserted via computed
    // style here — this checks the hook (class → app.css `--relay-power-{off,on}-{hover,pressed}-*`
    // tokens) that carries the PointerOver/Pressed hexes instead.
    expect(powerOff().className).toMatch(/\brelay-power-off-btn\b/);
    expect(powerOn().className).toMatch(/\brelay-power-on-btn\b/);

    // Idle Phase 36 tokens still apply underneath the new hover/pressed classes.
    expect(powerOff().style.backgroundColor).toBe("var(--relay-power-off-bg)");
    expect(powerOn().style.backgroundColor).toBe("var(--relay-power-on-bg)");
  });

  it("colors the RelayWarning banner with --conn-caution tokens (SystemFillColorCaution parity)", () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    const warning = screen.getByText(/릴레이는 장치 전원을 직접 차단·공급합니다/).closest("p") as HTMLElement;
    expect(warning.className).toMatch(/conn-caution/);
    expect(warning.className).not.toMatch(/amber-/);
    expect(warning.querySelector("svg.lucide-triangle-alert")).not.toBeNull();
  });

  it("draws the relay header and error-status icons with lucide, no Segoe private-use glyphs", () => {
    const { container, rerender } = render(<PowerTab deviceId={DEVICE_ID} />);

    expect(screen.getByRole("heading", { level: 2 }).querySelector("svg.lucide-zap")).not.toBeNull();
    // No codepoint from the Unicode private-use area (Segoe Fluent/MDL2) anywhere in the tab.
    expect(container.textContent).not.toMatch(/[\uE000-\uF8FF]/);

    const ellipse = container.querySelector(
      'span[aria-hidden="true"].shrink-0.rounded-full',
    ) as HTMLElement;
    expect(ellipse.querySelector("svg.lucide-circle-alert")).not.toBeNull();

    act(() => {
      useDeviceDetailStore.setState({ device: device({ hasError: true }) });
    });
    rerender(<PowerTab deviceId={DEVICE_ID} />);

    const errorEllipse = container.querySelector(
      'span[aria-hidden="true"].shrink-0.rounded-full',
    ) as HTMLElement;
    expect(errorEllipse.querySelector("svg.lucide-circle-alert")).not.toBeNull();
  });

  it("offers error clear only while the device reports an error", async () => {
    render(<PowerTab deviceId={DEVICE_ID} />);

    expect(screen.getByText("정상")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "에러 클리어" })).toBeDisabled();

    errorClear.mockResolvedValue(device({ hasError: false }));
    await act(async () => {
      useDeviceDetailStore.setState({ device: device({ hasError: true }) });
    });

    expect(screen.getByText("에러 발생")).toBeInTheDocument();
    const clearButton = screen.getByRole("button", { name: "에러 클리어" });
    expect(clearButton).toBeEnabled();

    await act(async () => {
      fireEvent.click(clearButton);
    });

    expect(errorClear).toHaveBeenCalledWith(DEVICE_ID);
    // Error clear never needs (or spends) an unlock.
    expect(relayUnlock).not.toHaveBeenCalled();
  });
});
