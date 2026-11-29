import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DeviceCard } from "./DeviceCard";
import { useDeviceStore } from "@/stores/deviceStore";
import { deviceMotionCtrl } from "@/ipc/device";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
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
    useDeviceStore.setState({ playMotion, stopMotion, lastSeenAt: {} });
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

  it("the 재생 button announces its Space shortcut and hints it in the tooltip", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const play = screen.getByRole("button", { name: "재생" });
    expect(play).toHaveAttribute("aria-keyshortcuts", "Space");
    expect(play).toHaveAttribute("title", "Space 키로 재생/일시정지");
  });

  it("renders the 상세 › hint", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("상세 ›")).toBeInTheDocument();
  });

  it("the card root is a plain <article data-device-card> with no role or tabindex, and is not among the button roles", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    const article = document.querySelector('article[data-device-card="3"]');
    expect(article).not.toBeNull();
    expect(article).not.toHaveAttribute("role");
    expect(article).not.toHaveAttribute("tabindex");

    const buttons = screen.getAllByRole("button");
    expect(buttons.every((el) => el.tagName !== "ARTICLE")).toBe(true);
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
    expect(screen.getByRole("button", { name: "재생" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "정지" })).toBeDisabled();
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
        <DeviceCard device={{ ...device, motionDataCount: 0 }} />
      </MemoryRouter>,
    );

    expect(screen.getByText("재생할 파일 없음")).toBeInTheDocument();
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
    expect(status.className).toContain("text-[hsl(var(--muted-foreground))]");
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

  it("colors the status bar with --conn-success for Ready and --conn-fault for Fault (DeviceCardStatusToBrushConverter parity)", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, cardStatus: "Ready" }} />
      </MemoryRouter>,
    );
    const readyBar = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(readyBar.style.backgroundColor).toBe("var(--conn-success)");

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, cardStatus: "Fault" }} />
      </MemoryRouter>,
    );
    const faultBar = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(faultBar.style.backgroundColor).toBe("var(--conn-fault)");
  });

  it("never renders a source badge", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("device-source-badge")).not.toBeInTheDocument();
  });
});
