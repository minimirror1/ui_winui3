import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { DeviceHeader } from "./DeviceHeader";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { DeviceVersionState } from "./useDeviceVersion";

const DEVICE: DeviceDto = {
  id: 3,
  name: "Dino",
  isConnected: true,
  statusMessage: "Ready",
  motionTotalTimeMs: 65_000,
  motionCurrentTimeMs: 5_000,
  motionState: "Playing",
  cardStatus: "Playing",
  motionProgress: 5_000 / 65_000,
  powerStatus: "ON",
  hasError: false,
  motorCount: 2,
  addressHex: "0x0013A20012345678",
  motionDataCount: 10,
  motionCreatedAt: null,
};

/** Nothing queried yet — what the header shows before `useDeviceVersion`'s first answer. */
const NO_VERSION: DeviceVersionState = {
  firmwareVersion: null,
  protocolVersion: null,
  error: null,
  isLoading: false,
  refresh: () => {},
};

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}

function renderHeader(
  device: DeviceDto | null,
  onBack: () => void = () => {},
  version: DeviceVersionState = NO_VERSION,
) {
  return render(
    <MemoryRouter initialEntries={["/devices/3"]}>
      <LocationProbe />
      <DeviceHeader device={device} version={version} onBack={onBack} />
    </MemoryRouter>,
  );
}

describe("DeviceHeader", () => {
  beforeEach(() => {
    useDeviceStore.setState({ order: [1, 3, 7] });
  });

  it("shows the padded id, name, motion state, and address", () => {
    renderHeader(DEVICE);

    expect(screen.getByText("03")).toBeInTheDocument();
    expect(screen.getByText("Dino")).toBeInTheDocument();
    expect(screen.getByText("재생 중", { selector: ".text-2xl.font-bold" })).toBeInTheDocument();
    expect(screen.getByText("0x0013A20012345678")).toBeInTheDocument();
  });

  it("calls onBack when the back button is clicked", () => {
    const onBack = vi.fn();
    renderHeader(DEVICE, onBack);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("renders the Back button with the lucide ArrowLeft icon", () => {
    renderHeader(DEVICE);

    const backButton = screen.getByRole("button", { name: "Back" });
    expect(backButton.querySelector("svg.lucide-arrow-left")).toBeInTheDocument();
  });

  it("falls back to placeholders before the device has loaded", () => {
    renderHeader(null);

    expect(screen.getByText("00")).toBeInTheDocument();
    expect(screen.getByText("응답 없음")).toBeInTheDocument();
    // name, Addr, firmware version, XBee protocol version.
    expect(screen.getAllByText("—")).toHaveLength(4);
  });

  it("shows both version strings once the query has answered", () => {
    renderHeader(DEVICE, () => {}, {
      ...NO_VERSION,
      firmwareVersion: "1.0.0.0",
      protocolVersion: "1.1.17.0",
    });

    expect(screen.getByText("펌웨어 버전")).toBeInTheDocument();
    expect(screen.getByText("1.0.0.0")).toBeInTheDocument();
    expect(screen.getByText("XBee 프로토콜 버전")).toBeInTheDocument();
    expect(screen.getByText("1.1.17.0")).toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("keeps the placeholder and puts the device's refusal in a tooltip", () => {
    // A board that predates `CMD_GET_VERSION 0x07`. No invented version, no toast.
    renderHeader(DEVICE, () => {}, {
      ...NO_VERSION,
      error: "Device did not recognize the command.",
    });

    const placeholders = screen.getAllByText("—");
    expect(placeholders).toHaveLength(2);
    for (const placeholder of placeholders) {
      expect(placeholder).toHaveAttribute("title", "Device did not recognize the command.");
    }
  });

  it("re-queries when the version refresh button is clicked", () => {
    const refresh = vi.fn();
    renderHeader(DEVICE, () => {}, { ...NO_VERSION, refresh });

    fireEvent.click(screen.getByRole("button", { name: "버전 다시 조회" }));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("disables the version refresh button while a query is in flight", () => {
    const refresh = vi.fn();
    renderHeader(DEVICE, () => {}, { ...NO_VERSION, isLoading: true, refresh });

    expect(screen.getByRole("button", { name: "버전 다시 조회" })).toBeDisabled();
  });

  it("renders each badge's label and state text with connected/ON/Playing colors", () => {
    const { container } = renderHeader({
      ...DEVICE,
      isConnected: true,
      powerStatus: "ON",
      motionState: "Playing",
    });

    expect(screen.getByText("통신")).toBeInTheDocument();
    expect(screen.getByText("통신").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-connected)",
    });
    expect(screen.getByText("릴레이").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-danger)",
    });
    expect(screen.getByText("재생").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-accent)",
    });

    const accentBar = container.querySelector(".block") as HTMLElement;
    expect(accentBar).toHaveStyle({ backgroundColor: "var(--conn-connected)" });
    // Phase 41 removed the dead `bg-green-500` fallback; keep guarding it.
    expect(accentBar.className).not.toMatch(/bg-green-500/);
  });

  it("gives Paused its own badge word so it cannot contradict the status word", () => {
    renderHeader({ ...DEVICE, motionState: "Paused" });

    expect(screen.getByText("재생").nextSibling).toHaveTextContent("일시정지");
    expect(screen.getByText("재생").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-accent)",
    });
    expect(
      screen.getByText("일시정지", { selector: ".text-2xl.font-bold" }),
    ).toBeInTheDocument();
  });

  it("renders disconnected/OFF/Stopped badge text and colors", () => {
    const { container } = renderHeader({
      ...DEVICE,
      isConnected: false,
      powerStatus: "OFF",
      motionState: "Stopped",
    });

    expect(screen.getByText("통신").nextSibling).toHaveTextContent("연결 끊김");
    expect(screen.getByText("릴레이").nextSibling).toHaveTextContent("OFF");
    expect(screen.getByText("재생").nextSibling).toHaveTextContent("정지");
    expect(screen.getByText("통신").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-disconnected)",
    });
    expect(screen.getByText("릴레이").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-neutral)",
    });
    expect(screen.getByText("재생").nextSibling as HTMLElement).toHaveStyle({
      color: "var(--conn-neutral)",
    });

    const accentBar = container.querySelector(".block") as HTMLElement;
    expect(accentBar).toHaveStyle({ backgroundColor: "var(--conn-disconnected)" });
  });

  it("navigates to the previous/next device in deviceStore.order", () => {
    renderHeader(DEVICE);

    fireEvent.click(screen.getByRole("button", { name: "Previous device" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/1");

    fireEvent.click(screen.getByRole("button", { name: "Next device" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/7");
  });

  it("disables Previous device at the start of order, Next device at the end", () => {
    useDeviceStore.setState({ order: [3, 7] });
    renderHeader(DEVICE);
    expect(screen.getByRole("button", { name: "Previous device" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next device" })).toBeEnabled();
  });

  it("disables Next device at the start of order, Previous device at the end", () => {
    useDeviceStore.setState({ order: [1, 3] });
    renderHeader(DEVICE);
    expect(screen.getByRole("button", { name: "Previous device" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next device" })).toBeDisabled();
  });

  it("disables both prev/next buttons when device is null", () => {
    renderHeader(null);
    expect(screen.getByRole("button", { name: "Previous device" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next device" })).toBeDisabled();
  });
});
