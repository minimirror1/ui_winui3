import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { DeviceHeader } from "./DeviceHeader";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";
import i18n from "@/i18n";

const DEVICE = makeDevice({
  id: 3,
  name: "Dino",
  statusMessage: "Ready",
  motionTotalTimeMs: 65_000,
  motionCurrentTimeMs: 5_000,
  motionState: "Playing",
  cardStatus: "Playing",
  motionProgress: 5_000 / 65_000,
  powerStatus: "ON",
  motorCount: 2,
  addressHex: "0x0013A20012345678",
  motionDataCount: 10,
});

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

function renderHeader(
  device: DeviceDto | null,
  onBack: () => void = () => {},
  tab = "overview",
) {
  return render(
    <MemoryRouter initialEntries={["/devices/3"]}>
      <LocationProbe />
      <DeviceHeader device={device} onBack={onBack} tab={tab} />
    </MemoryRouter>,
  );
}

describe("DeviceHeader", () => {
  beforeEach(() => {
    useDeviceStore.setState({ order: [1, 3, 7] });
  });

  it("shows the padded id, name, and motion state", () => {
    renderHeader(DEVICE);

    expect(screen.getByText("03")).toBeInTheDocument();
    expect(screen.getByText("Dino")).toBeInTheDocument();
    expect(screen.getByTestId("device-status-pill")).toHaveTextContent("재생 중");
  });

  it("keeps the status out of the name: its own pill, not a sibling in the name row", () => {
    renderHeader({ ...DEVICE, motionState: "Stopped" });

    const name = screen.getByText("Dino");
    const pill = screen.getByTestId("device-status-pill");
    expect(name.parentElement).not.toContainElement(pill);
    expect(pill).toHaveClass("bg-muted", "rounded-full", "shrink-0");
    // A long name truncates (full text in the tooltip) instead of squeezing the pill.
    expect(name).toHaveClass("truncate");
    expect(name).toHaveAttribute("title", "Dino");
  });

  it.each([
    ["error", { hasError: true }, "오류", ".lucide-octagon-alert"],
    ["no response", { isConnected: false }, "응답 없음", ".lucide-wifi-off"],
    ["paused", { motionState: "Paused" }, "일시정지", ".lucide-pause"],
  ])("the status pill for %s carries its icon", (_name, patch, word, icon) => {
    renderHeader({ ...DEVICE, ...patch });

    const pill = screen.getByTestId("device-status-pill");
    expect(pill).toHaveTextContent(word);
    expect(pill.querySelector(icon)).not.toBeNull();
  });

  it("calls onBack when the back button is clicked", () => {
    const onBack = vi.fn();
    renderHeader(DEVICE, onBack);

    fireEvent.click(screen.getByRole("button", { name: "뒤로" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("renders the Back button with the lucide ArrowLeft icon", () => {
    renderHeader(DEVICE);

    const backButton = screen.getByRole("button", { name: "뒤로" });
    expect(backButton.querySelector("svg.lucide-arrow-left")).toBeInTheDocument();
  });

  it("gives the back / previous / next icon buttons a 32×32 hit target (q10-c6-2)", () => {
    renderHeader(DEVICE);

    for (const name of ["뒤로", "이전 장치", "다음 장치"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("h-8", "w-8");
    }
  });

  it("names the back / previous / next buttons in Korean", () => {
    renderHeader(DEVICE);

    for (const name of ["뒤로", "이전 장치", "다음 장치"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("names the back / previous / next buttons in English when the language is en", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    try {
      renderHeader(DEVICE);

      for (const name of ["Back", "Previous device", "Next device"]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("falls back to placeholders before the device has loaded", () => {
    renderHeader(null);

    expect(screen.getByText("00")).toBeInTheDocument();
    expect(screen.getByText("응답 없음")).toBeInTheDocument();
    // name.
    expect(screen.getAllByText("—")).toHaveLength(1);
  });

  // ISA-101 calm colours (q10-c4-4): connected and relay ON are normal (neutral), only playing gets the accent.
  it("renders connected/ON as neutral and Playing as the active accent; the accent bar follows the device tone", () => {
    renderHeader({
      ...DEVICE,
      isConnected: true,
      powerStatus: "ON",
      motionState: "Playing",
    });

    expect(screen.getByText("통신")).toBeInTheDocument();
    expect((screen.getByText("통신").nextSibling as HTMLElement).style.color).toBe("hsl(var(--foreground))");
    expect((screen.getByText("릴레이").nextSibling as HTMLElement).style.color).toBe("hsl(var(--foreground))");
    // The Play badge would repeat the big "재생 중" word, so it is not rendered (V4).
    expect(screen.queryByText("재생")).toBeNull();

    const accentBar = screen.getByTestId("device-header-accent");
    expect(accentBar.dataset.tone).toBe("active");
    expect(accentBar.style.backgroundColor).toBe("var(--tone-active)");
    // Phase 41 removed the dead `bg-green-500` fallback; keep guarding it.
    expect(accentBar.className).not.toMatch(/bg-green-500/);
  });

  it("draws no accent bar for a healthy stopped device, and red for an error", () => {
    const { unmount } = renderHeader({ ...DEVICE, isConnected: true, motionState: "Stopped" });
    expect(screen.getByTestId("device-header-accent").style.backgroundColor).toBe("transparent");
    unmount();

    renderHeader({ ...DEVICE, isConnected: true, hasError: true });
    expect(screen.getByTestId("device-header-accent").dataset.tone).toBe("fault");
    expect(screen.getByTestId("device-header-accent").style.backgroundColor).toBe("var(--tone-fault)");
  });

  it("shows Paused once, as the status word, with no duplicate Play badge", () => {
    renderHeader({ ...DEVICE, motionState: "Paused" });

    expect(screen.queryByText("재생")).toBeNull();
    expect(screen.getAllByText("일시정지")).toHaveLength(1);
    expect(screen.getByTestId("device-status-pill")).toHaveTextContent("일시정지");
  });

  // V4 (reaudit-c8): the status word must not appear twice; Com/Relay stay.
  it.each([
    ["Playing", "재생 중"],
    ["Paused", "일시정지"],
    ["Stopped", "정지"],
  ])("drops the Play badge for a healthy %s device but keeps Com and Relay", (motionState, word) => {
    renderHeader({ ...DEVICE, isConnected: true, hasError: false, motionState });

    expect(screen.getAllByText(word)).toHaveLength(1);
    expect(screen.queryByText("재생")).toBeNull();
    expect(screen.getByText("통신")).toBeInTheDocument();
    expect(screen.getByText("릴레이")).toBeInTheDocument();
  });

  it("keeps the Play badge when an error outranks the motion word", () => {
    renderHeader({ ...DEVICE, isConnected: true, hasError: true, motionState: "Playing" });

    expect(screen.getByText("재생").nextSibling).toHaveTextContent("재생 중");
    expect((screen.getByText("재생").nextSibling as HTMLElement).style.color).toBe("var(--tone-active)");
  });

  it("draws the header as a bordered card with the stripe on its inner left edge, unclipped for focus rings", () => {
    const { container } = renderHeader({ ...DEVICE, isConnected: true, hasError: true });

    const accent = screen.getByTestId("device-header-accent");
    const card = accent.parentElement as HTMLElement;
    expect(card).toBe(container.querySelector(".rounded-lg"));
    expect(card).toHaveClass("relative", "rounded-lg", "border", "border-border", "bg-card");
    // `overflow-hidden` would cut the focus ring of the icon buttons and of the tabs on the card's edge.
    expect(card).not.toHaveClass("overflow-hidden");
    expect(accent).toHaveClass("absolute", "inset-y-0", "left-0", "rounded-l-[7px]");
    expect(accent).toHaveAttribute("aria-hidden", "true");
  });

  it("draws its children (the page's tab row) inside the card, under a divider", () => {
    render(
      <MemoryRouter initialEntries={["/devices/3"]}>
        <DeviceHeader device={DEVICE} onBack={() => {}} tab="overview">
          <div role="tablist" aria-label="tabs" />
        </DeviceHeader>
      </MemoryRouter>,
    );

    const card = screen.getByTestId("device-header-accent").parentElement as HTMLElement;
    const row = screen.getByRole("tablist").parentElement as HTMLElement;
    expect(card).toContainElement(row);
    expect(row).toHaveClass("border-t", "border-border", "px-4");
  });

  it("renders disconnected/OFF as offline grey and Stopped as neutral", () => {
    renderHeader({
      ...DEVICE,
      isConnected: false,
      powerStatus: "OFF",
      motionState: "Stopped",
    });

    expect(screen.getByText("통신").nextSibling).toHaveTextContent("연결 끊김");
    expect(screen.getByText("릴레이").nextSibling).toHaveTextContent("OFF");
    expect(screen.getByText("재생").nextSibling).toHaveTextContent("정지");
    expect((screen.getByText("통신").nextSibling as HTMLElement).style.color).toBe("var(--tone-offline)");
    expect((screen.getByText("릴레이").nextSibling as HTMLElement).style.color).toBe("var(--tone-offline)");
    expect((screen.getByText("재생").nextSibling as HTMLElement).style.color).toBe("hsl(var(--foreground))");

    const accentBar = screen.getByTestId("device-header-accent");
    expect(accentBar.dataset.tone).toBe("offline");
    expect(accentBar.style.backgroundColor).toBe("var(--tone-offline)");
  });

  it("navigates to the previous/next device in deviceStore.order", () => {
    renderHeader(DEVICE);

    fireEvent.click(screen.getByRole("button", { name: "이전 장치" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/1");

    fireEvent.click(screen.getByRole("button", { name: "다음 장치" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/7");
  });

  it("disables Previous device at the start of order, Next device at the end", () => {
    useDeviceStore.setState({ order: [3, 7] });
    renderHeader(DEVICE);
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeEnabled();
  });

  it("disables Next device at the start of order, Previous device at the end", () => {
    useDeviceStore.setState({ order: [1, 3] });
    renderHeader(DEVICE);
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeDisabled();
  });

  it("disables both prev/next buttons when device is null", () => {
    renderHeader(null);
    expect(screen.getByRole("button", { name: "이전 장치" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "다음 장치" })).toBeDisabled();
  });

  it("keeps the current tab in the query string when navigating to the previous/next device", () => {
    renderHeader(DEVICE, () => {}, "power");

    fireEvent.click(screen.getByRole("button", { name: "다음 장치" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/7?tab=power");
  });
});
