import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { DeviceCard } from "./DeviceCard";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { deviceMotionCtrl } from "@/ipc/device";
import { announce } from "@/shell/announcer";
import { makeDevice } from "@/test/fixtures";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { TONE } from "@/lib/statusTone";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));

vi.mock("@/shell/announcer", () => ({ announce: vi.fn() }));

const navigateMock = vi.fn();
vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return { ...actual, useNavigate: () => navigateMock };
});

const device = makeDevice({
  id: 3,
  name: "Dino",
  statusMessage: "Ready",
  motionTotalTimeMs: 65_000,
  motionCurrentTimeMs: 5_000,
  motionState: "Stopped",
  cardStatus: "Ready",
  motionProgress: 5_000 / 65_000,
  powerStatus: "ON",
  motorCount: 4,
  addressHex: "0x0013A20012345678",
  motionDataCount: 5,
});

describe("DeviceCard", () => {
  const playMotion = vi.fn();
  const stopMotion = vi.fn();
  const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    playMotion.mockReset();
    stopMotion.mockReset();
    mockMotionCtrl.mockReset();
    navigateMock.mockReset();
    useDeviceStore.setState({ playMotion, stopMotion, lastSeenAt: {}, motionPending: {} });
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useDashboardLockStore.getState().unlock();
  });

  it("renders the padded id and the zero-padded current/total time (TimeSpanToShortStringConverter D2:D2 parity)", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("03")).toBeInTheDocument();
    expect(screen.getByText("00:05")).toBeInTheDocument();
    expect(screen.getByText("01:05")).toBeInTheDocument();
    expect(screen.queryByText("1:05")).not.toBeInTheDocument();
  });

  it("the name/status link is the keyboard entry to the device detail route", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link")).toHaveAttribute("href", "/devices/3");
  });

  it("falls back to the translated default name when the device has none", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, name: "" }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("장치 3")).toBeInTheDocument();
    expect(screen.queryByText("Device 3")).not.toBeInTheDocument();
  });

  it("treats a persisted literal 'Device 3' name as a placeholder too", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, name: "Device 3" }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("장치 3")).toBeInTheDocument();
    expect(screen.queryByText("Device 3")).not.toBeInTheDocument();
  });

  it("a real saved-list name wins over the live (objet) name, in the title and the card's accessible name", () => {
    useSavedDevicesStore.setState({
      list: { version: 1, savedAt: "", devices: [{ id: 3, name: "Lobby Dino", note: null }] },
      loaded: true,
    });
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Lobby Dino")).toBeInTheDocument();
    expect(screen.queryByText("Dino")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: /^Lobby Dino \(03번\)/ })).toBeInTheDocument();
  });

  it("a placeholder saved name falls through to the live (objet) name", () => {
    useSavedDevicesStore.setState({
      list: { version: 1, savedAt: "", devices: [{ id: 3, name: "Device 3", note: null }] },
      loaded: true,
    });
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("Dino")).toBeInTheDocument();
  });

  it("clicking the card body navigates to /devices/:id", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const article = document.querySelector('article[data-device-card="3"]') as HTMLElement;
    fireEvent.click(article);

    expect(navigateMock).toHaveBeenCalledWith("/devices/3");
  });

  it("clicking 재생 does not navigate", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "재생" }));

    expect(navigateMock).not.toHaveBeenCalled();
    expect(playMotion).toHaveBeenCalledWith(3);
  });

  it("the card root announces Space/Enter; the 재생 tooltip says to select the card first", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const card = screen.getByRole("group", { name: "Dino (03번) — 정지" });
    expect(card).toHaveAttribute("aria-keyshortcuts", "Space Enter");
    const play = screen.getByRole("button", { name: "재생" });
    expect(play).not.toHaveAttribute("aria-keyshortcuts");
    expect(play).toHaveAttribute("title", "카드를 선택(Tab)한 뒤 Space 키로 재생/일시정지");
  });

  it("renders the 상세 › hint", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("상세 ›")).toBeInTheDocument();
  });

  it("the card root is a focusable named group (name, id, status word), not a button", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );

    const card = screen.getByRole("group", { name: "Dino (03번) — 재생 중" });
    expect(card.tagName).toBe("ARTICLE");
    expect(card).toHaveAttribute("data-device-card", "3");
    expect(card).toHaveAttribute("tabindex", "0");
    card.focus();
    expect(document.activeElement).toBe(card);

    const buttons = screen.getAllByRole("button");
    expect(buttons.every((el) => el.tagName !== "ARTICLE")).toBe(true);
  });

  it("names an offline card with its 응답 없음 status word", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: false }} />
      </MemoryRouter>,
    );

    expect(screen.getByRole("group", { name: "Dino (03번) — 응답 없음" })).toBeInTheDocument();
  });

  it("Enter on the focused card root opens the device detail", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const card = screen.getByRole("group");
    card.focus();
    const notPrevented = fireEvent.keyDown(card, { key: "Enter" });

    expect(notPrevented).toBe(false);
    expect(navigateMock).toHaveBeenCalledWith("/devices/3");
  });

  it("Enter on an inner button keeps its native behaviour and does not navigate", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    for (const name of ["재생", "정지"]) {
      const button = screen.getByRole("button", { name });
      button.focus();
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    }

    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("arrow keys, Home and End move focus between card roots in DOM order (clamped, no wrap)", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, id: 1, name: "A" }} />
        <DeviceCard device={{ ...device, id: 2, name: "B" }} />
        <DeviceCard device={{ ...device, id: 3, name: "C" }} />
      </MemoryRouter>,
    );
    const [a, b, c] = screen.getAllByRole("group");
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

    a.focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(b);
    press("ArrowDown");
    expect(document.activeElement).toBe(c);
    press("ArrowRight");
    expect(document.activeElement).toBe(c);
    press("ArrowLeft");
    expect(document.activeElement).toBe(b);
    press("ArrowUp");
    expect(document.activeElement).toBe(a);
    press("ArrowUp");
    expect(document.activeElement).toBe(a);
    press("End");
    expect(document.activeElement).toBe(c);
    press("Home");
    expect(document.activeElement).toBe(a);
  });

  it("arrow keys on an inner control do not move focus to another card", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, id: 1, name: "A" }} />
        <DeviceCard device={{ ...device, id: 2, name: "B" }} />
      </MemoryRouter>,
    );
    const play = screen.getAllByRole("button", { name: "재생" })[0];
    play.focus();

    expect(fireEvent.keyDown(play, { key: "ArrowRight" })).toBe(true);
    expect(document.activeElement).toBe(play);
  });

  it("a status change while the card root is focused is read out once in a polite status line", () => {
    const { rerender } = render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("");

    screen.getByRole("group").focus();
    expect(status).toHaveTextContent("");
    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );
    expect(status).toHaveTextContent("재생 중");

    (document.activeElement as HTMLElement).blur();
    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Paused" }} />
      </MemoryRouter>,
    );
    expect(status).toHaveTextContent("");
  });

  it("calls playMotion with the device id when not playing", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "재생" }));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).not.toHaveBeenCalled();
  });

  it("calls stopMotion with the device id from the Stop button", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "정지" }));

    expect(stopMotion).toHaveBeenCalledWith(3);
  });

  it("while playing, the Play control is labelled Pause and calls deviceMotionCtrl(id, 'Pause') instead of playMotion/stopMotion", () => {
    mockMotionCtrl.mockResolvedValue(null);
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "일시정지" }));

    expect(mockMotionCtrl).toHaveBeenCalledWith(3, "Pause");
    expect(playMotion).not.toHaveBeenCalled();
    expect(stopMotion).not.toHaveBeenCalled();
  });

  it("ignores a second click while the first action is still pending, and disables both transport buttons", () => {
    playMotion.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const playButton = screen.getByRole("button", { name: "재생" });
    fireEvent.click(playButton);
    fireEvent.click(playButton);

    expect(playMotion).toHaveBeenCalledTimes(1);
    // The clicked button turns busy (spinner, same accessible name); the other one is disabled outright.
    const busy = screen.getByRole("button", { name: "재생" });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy).toHaveAttribute("aria-disabled", "true");
    expect(busy.querySelector("[data-pending-spinner]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "정지" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "정지" }));
    expect(stopMotion).not.toHaveBeenCalled();
  });

  it("shows the spinner on Stop while a stop is in flight, then a brief check once it resolves (t19-c16b)", async () => {
    let resolveStop: () => void = () => {};
    stopMotion.mockReturnValue(new Promise<void>((resolve) => (resolveStop = resolve)));
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "정지" }));
    const stop = screen.getByRole("button", { name: "정지" });
    expect(stop).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "재생" })).toBeDisabled();

    await act(async () => resolveStop());
    expect(stop).not.toHaveAttribute("aria-busy");
    expect(stop.querySelector("[data-succeeded-check]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "재생" }).querySelector("[data-succeeded-check]")).toBeNull();
    expect(screen.getByRole("button", { name: "재생" })).not.toBeDisabled();
  });

  it("renders 오류 when hasError is true", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, hasError: true }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("오류")).toBeInTheDocument();
  });

  it("renders 재생할 파일 없음 when motionDataCount is 0", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionDataCount: 0, motionState: "Idle", motionTotalTimeMs: 0 }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("재생할 파일 없음")).toBeInTheDocument();
  });

  it.each<[string, Partial<DeviceDto>]>([
    ["the files were never listed", { motionDataCount: null }],
    ["the device is playing", { motionDataCount: 0, motionState: "Playing" }],
    ["a motion duration is loaded", { motionDataCount: 0, motionTotalTimeMs: 94_000 }],
  ])("does not render 재생할 파일 없음 when %s", (_, overrides) => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Idle", motionTotalTimeMs: 0, ...overrides }} />
      </MemoryRouter>,
    );

    expect(screen.queryByText("재생할 파일 없음")).not.toBeInTheDocument();
  });

  it("de-emphasizes the card and shows 응답 없음 when isConnected is false, with no seconds text absent a lastSeenAt entry", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: false }} />
      </MemoryRouter>,
    );

    const status = screen.getByText("응답 없음");
    expect(screen.queryByText(/마지막 응답/)).not.toBeInTheDocument();
    const article = document.querySelector('article[data-device-card="3"]') as HTMLElement;
    // Dashed border + offline icon + muted status word — not a card-wide opacity, which would fade
    // the already-muted text below 4.5:1 (`test/theme-contrast.test.ts`).
    expect(article.className).toContain("border-dashed");
    expect(status.className).toContain("text-muted-foreground");
    expect(status.querySelector(".lucide-wifi-off")).not.toBeNull();
    for (const el of [article, ...article.querySelectorAll("*")]) {
      expect(el.getAttribute("class") ?? "").not.toMatch(/(^|\s)opacity-/);
    }
  });

  it("keeps a connected card solid-bordered with no offline icon", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: true }} />
      </MemoryRouter>,
    );

    const article = document.querySelector('article[data-device-card="3"]') as HTMLElement;
    expect(article.className).not.toContain("border-dashed");
    expect(article.querySelector(".lucide-wifi-off")).toBeNull();
  });

  it("renders the last-seen seconds once the store has a lastSeenAt entry for this device", () => {
    useDeviceStore.setState({ lastSeenAt: { 3: Date.now() - 5_000 } });

    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: false }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("마지막 응답 5초 전")).toBeInTheDocument();
  });

  // ISA-101 calm colours (q10-c4-4): healthy is grey/no stripe, colour only for active and abnormal states.
  it.each([
    ["Ready (stopped)", { motionState: "Stopped" }, "neutral", "transparent", "var(--tone-neutral)"],
    ["Idle", { motionState: "Idle", cardStatus: "Idle" }, "neutral", "transparent", "var(--tone-neutral)"],
    ["Playing", { motionState: "Playing", cardStatus: "Playing" }, "active", "var(--tone-active)", "var(--tone-active)"],
    ["error", { hasError: true, cardStatus: "Fault" }, "fault", "var(--tone-fault)", "var(--tone-fault)"],
    ["no response", { isConnected: false, cardStatus: "Fault" }, "offline", "var(--tone-offline)", "var(--tone-offline)"],
  ] as const)("%s: tone %s, stripe %s, progress %s", (_name, patch, tone, stripe, fill) => {
    const { container } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, ...patch }} />
      </MemoryRouter>,
    );
    const article = container.querySelector("article") as HTMLElement;
    expect(article.dataset.tone).toBe(tone);
    expect(screen.getByTestId("device-card-stripe").style.backgroundColor).toBe(stripe);
    const progress = article.querySelector('[style*="width"]') as HTMLElement;
    expect(progress.style.backgroundColor).toBe(fill);
  });

  it("paused keeps the active hue but dashes the stripe and shows a Pause icon, so it is not read as playing", () => {
    const { container } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Paused", cardStatus: "Playing" }} />
      </MemoryRouter>,
    );
    const stripe = screen.getByTestId("device-card-stripe");
    expect(container.querySelector("article")?.dataset.tone).toBe("active");
    expect(stripe.style.backgroundColor).toBe("");
    expect(stripe.style.backgroundImage).toContain("repeating-linear-gradient");
    expect(stripe.style.backgroundImage).toContain("var(--tone-active)");
    const word = screen.getByText("일시정지", { selector: "p" });
    expect(word.querySelector(".lucide-pause")).not.toBeNull();
  });

  it("a fault is never colour alone: the status word is red and carries an alert icon", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, hasError: true, cardStatus: "Fault" }} />
      </MemoryRouter>,
    );
    const word = screen.getByText("오류", { selector: "p" });
    expect(word.style.color).toBe("var(--tone-fault)");
    expect(word.querySelector(".lucide-octagon-alert")).not.toBeNull();
  });

  it("the device name outranks the status: larger text, with the status in its own pill", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );
    const name = screen.getByText("Dino");
    expect(name).toHaveClass("truncate", "text-lg", "font-semibold");
    expect(name).not.toHaveClass("text-muted-foreground");
    expect(name).toHaveAttribute("title", "Dino");
    expect(screen.getByTestId("device-status-pill")).toHaveClass("text-sm", "bg-muted", "rounded-full");
  });

  it("a healthy card has no status icon and no coloured status word", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );
    const word = screen.getByText("정지", { selector: "p" });
    expect(word.style.color).toBe("");
    expect(word.querySelector("svg")).toBeNull();
  });

  it("the per-card Stop button is an outline control, not the alarm red, even while playing", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing", cardStatus: "Playing" }} />
      </MemoryRouter>,
    );
    const stop = screen.getByRole("button", { name: "정지" });
    expect(stop.className).not.toContain("--danger");
    expect(stop.className).toContain("border");
  });

  it("never renders a source badge", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("device-source-badge")).not.toBeInTheDocument();
  });

  describe("dashboard lock", () => {
    const HINT = "잠겨 있습니다. 제목 줄의 잠금 해제를 누른 뒤 사용할 수 있습니다.";
    const renderCard = (patch = {}) =>
      render(
        <MemoryRouter>
          <DeviceCard device={{ ...device, ...patch }} />
        </MemoryRouter>,
      );

    beforeEach(() => {
      vi.mocked(announce).mockClear();
      useDashboardLockStore.getState().lock();
      useDashboardLockStore.setState({ attentionSeq: 0 });
    });

    it.each([
      ["Stopped", "재생"],
      ["Stopped", "정지"],
      ["Playing", "일시정지"],
    ])("locked while %s: 「%s」 is aria-disabled but focusable, and says how to unlock", (motionState, name) => {
      const { container } = renderCard({ motionState });
      const button = screen.getByRole("button", { name });

      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).not.toHaveAttribute("disabled");
      button.focus();
      expect(document.activeElement).toBe(button);
      expect(button).toHaveAttribute("title", HINT);
      expect(button).toHaveAccessibleDescription(HINT);
      expect(container.querySelectorAll(".lucide-lock")).toHaveLength(1);
    });

    it.each([
      ["Stopped", "재생"],
      ["Stopped", "정지"],
      ["Playing", "일시정지"],
    ])("locked while %s: pressing 「%s」 sends nothing, points at the toggle and stays put", (motionState, name) => {
      renderCard({ motionState });
      const button = screen.getByRole("button", { name });
      button.focus();

      fireEvent.keyDown(button, { key: "Enter" });
      fireEvent.click(button);

      expect(playMotion).not.toHaveBeenCalled();
      expect(stopMotion).not.toHaveBeenCalled();
      expect(mockMotionCtrl).not.toHaveBeenCalled();
      expect(useDashboardLockStore.getState().attentionSeq).toBe(1);
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(HINT);
      expect(navigateMock).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
    });

    it("locked: the card itself still opens the detail page by click and Enter", () => {
      renderCard();
      const card = screen.getByRole("group");

      fireEvent.click(card);
      fireEvent.keyDown(card, { key: "Enter" });

      expect(navigateMock).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("link")).toHaveAttribute("href", "/devices/3");
    });

    it("unlocked: no aria-disabled, no lock glyph, and the Space tooltip is back", () => {
      useDashboardLockStore.getState().unlock();
      const { container } = renderCard();

      for (const name of ["재생", "정지"]) {
        const button = screen.getByRole("button", { name });
        expect(button).not.toHaveAttribute("aria-disabled");
        expect(button).not.toHaveAttribute("aria-describedby");
      }
      expect(container.querySelector(".lucide-lock")).toBeNull();
      expect(screen.getByRole("button", { name: "재생" })).toHaveAttribute(
        "title",
        "카드를 선택(Tab)한 뒤 Space 키로 재생/일시정지",
      );
    });

    it.each(["재생", "정지"])("a 「%s」 command refills the unlock window", (name) => {
      const almostOver = Date.now() + 5_000;
      useDashboardLockStore.setState({ locked: false, unlockDeadlineMs: almostOver, secondsRemaining: 5 });
      renderCard();

      fireEvent.click(screen.getByRole("button", { name }));

      expect(useDashboardLockStore.getState().unlockDeadlineMs).toBeGreaterThan(almostOver + 50_000);
      expect(useDashboardLockStore.getState().secondsRemaining).toBe(60);
    });

    it("relocking while a command is in flight keeps its spinner and leaves the other button focusable", () => {
      useDashboardLockStore.getState().unlock();
      playMotion.mockReturnValue(new Promise(() => {}));
      renderCard();
      fireEvent.click(screen.getByRole("button", { name: "재생" }));

      act(() => useDashboardLockStore.getState().lock());

      expect(screen.getByRole("button", { name: "재생" })).toHaveAttribute("aria-busy", "true");
      const stop = screen.getByRole("button", { name: "정지" });
      expect(stop).toHaveAttribute("aria-disabled", "true");
      expect(stop).not.toHaveAttribute("disabled");
      fireEvent.click(stop);
      expect(stopMotion).not.toHaveBeenCalled();
    });
  });
});

describe("DeviceCard PING figures", () => {
  const silent = makeDevice({
    id: 3,
    isConnected: false,
    consecutivePingMisses: 3,
    pingOk: 197,
    pingTotal: 200,
  });

  function renderCard(overrides: Partial<typeof silent> = {}) {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...silent, ...overrides }} />
      </MemoryRouter>,
    );
    return screen.getByRole("group");
  }

  beforeEach(() => {
    navigateMock.mockReset();
    useDeviceStore.setState({ lastSeenAt: {}, motionPending: {} });
    useSavedDevicesStore.setState(savedDevicesInitialState);
  });

  it("badges the run of misses once it reaches the threshold, with the success rate", () => {
    renderCard();

    expect(screen.getByText("3회 무응답")).toBeInTheDocument();
    expect(screen.getByText("PING 98.5%")).toBeInTheDocument();
  });

  it("shows no badge while the misses are still being absorbed", () => {
    renderCard({ isConnected: true, consecutivePingMisses: 2 });

    expect(screen.queryByText(/회 무응답/)).not.toBeInTheDocument();
    expect(screen.getByText("PING 98.5%")).toBeInTheDocument();
  });

  it("leaves the rate out before the first PING", () => {
    const card = renderCard({ consecutivePingMisses: 0, pingOk: 0, pingTotal: 0 });

    expect(card).not.toHaveTextContent("PING");
    expect(card).not.toHaveTextContent("NaN");
  });

  it("shows the power state with the figures, not in the control row, even before the first PING", () => {
    renderCard({ isConnected: true, consecutivePingMisses: 0, pingOk: 0, pingTotal: 0, powerStatus: "ON" });

    const power = screen.getByText("전원 ON");
    const controls = screen.getByRole("button", { name: "재생" }).parentElement!.parentElement!;
    expect(controls).toContainElement(screen.getByText("상세 ›"));
    expect(controls).not.toContainElement(power);
    expect(power.className).not.toMatch(/border|rounded/);
  });

  it.each([
    ["ON", "전원 ON", TONE.neutral.text],
    ["OFF", "전원 OFF", TONE.offline.text],
  ])("power %s uses the relay tone", (powerStatus, label, color) => {
    renderCard({ powerStatus });

    expect(screen.getByText(label).style.color).toBe(color);
  });

  it("keeps the playback times and figures at 12px, with the current time in full contrast", () => {
    renderCard({ motionCurrentTimeMs: 5_000, motionTotalTimeMs: 65_000 });

    const current = screen.getByText("00:05");
    expect(current.className).toContain("text-foreground");
    expect(screen.getByText("01:05").className).not.toContain("text-foreground");
    expect(current.parentElement!.className).toMatch(/(^|\s)text-xs(\s|$)/);
    expect(screen.getByText("PING 98.5%").parentElement!.className).toMatch(/(^|\s)text-xs(\s|$)/);
  });

  it("a disconnected card still opens the device detail, from its body or its badge", () => {
    const card = renderCard();

    fireEvent.click(card);
    fireEvent.click(screen.getByText("3회 무응답"));
    fireEvent.click(screen.getByText("PING 98.5%"));

    expect(navigateMock.mock.calls).toEqual([["/devices/3"], ["/devices/3"], ["/devices/3"]]);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/devices/3");
  });
});
