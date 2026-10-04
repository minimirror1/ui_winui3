import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeviceHeader } from "./DeviceHeader";
import type { DeviceDto } from "@/ipc/DeviceDto";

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

describe("DeviceHeader", () => {
  it("shows the padded id, name, motion state, and address", () => {
    render(<DeviceHeader device={DEVICE} onBack={() => {}} />);

    expect(screen.getByText("03")).toBeInTheDocument();
    expect(screen.getByText("Dino")).toBeInTheDocument();
    expect(screen.getByText("Playing")).toBeInTheDocument();
    expect(screen.getByText("0x0013A20012345678")).toBeInTheDocument();
  });

  it("calls onBack when the back button is clicked", () => {
    const onBack = vi.fn();
    render(<DeviceHeader device={DEVICE} onBack={onBack} />);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it("renders the Back button with the lucide ArrowLeft icon", () => {
    render(<DeviceHeader device={DEVICE} onBack={() => {}} />);

    const backButton = screen.getByRole("button", { name: "Back" });
    expect(backButton.querySelector("svg.lucide-arrow-left")).toBeInTheDocument();
  });

  it("falls back to placeholders before the device has loaded", () => {
    render(<DeviceHeader device={null} onBack={() => {}} />);

    expect(screen.getByText("00")).toBeInTheDocument();
    expect(screen.getByText("Idle")).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("colors the motion pill with --conn-accent while Playing|Paused, else --conn-neutral", () => {
    const pillDot = (label: string) => {
      // getByText returns the pill wrapper (text is a child node); the styled circle is inside it.
      const pill = screen.getByText(label);
      return pill.querySelector('[aria-hidden="true"]') as HTMLElement;
    };

    const { rerender } = render(
      <DeviceHeader device={{ ...DEVICE, motionState: "Playing" }} onBack={() => {}} />,
    );
    expect(pillDot("Playing")).toHaveStyle({ backgroundColor: "var(--conn-accent)" });

    rerender(<DeviceHeader device={{ ...DEVICE, motionState: "Paused" }} onBack={() => {}} />);
    expect(pillDot("Paused")).toHaveStyle({ backgroundColor: "var(--conn-accent)" });

    rerender(<DeviceHeader device={{ ...DEVICE, motionState: "Stopped" }} onBack={() => {}} />);
    expect(pillDot("Stopped")).toHaveStyle({ backgroundColor: "var(--conn-neutral)" });
  });

  it("colors the left accent bar and Com dot with --conn-connected/--conn-disconnected (BoolToColorBrush parity)", () => {
    // IndicatorRow's `color` prop is required (Phase 41 removed the dead bg-green-500 fallback).
    const { container, rerender } = render(
      <DeviceHeader device={{ ...DEVICE, isConnected: true }} onBack={() => {}} />,
    );
    const accentBar = container.querySelector(".block") as HTMLElement;
    expect(accentBar).toHaveStyle({ backgroundColor: "var(--conn-connected)" });
    const comDot = screen.getByText("Com").nextSibling as HTMLElement;
    expect(comDot).toHaveStyle({ backgroundColor: "var(--conn-connected)" });
    expect(accentBar.className).not.toMatch(/bg-green-500/);
    expect(comDot.className).not.toMatch(/bg-green-500/);

    rerender(<DeviceHeader device={{ ...DEVICE, isConnected: false }} onBack={() => {}} />);
    const disconnectedAccentBar = container.querySelector(".block") as HTMLElement;
    expect(disconnectedAccentBar).toHaveStyle({ backgroundColor: "var(--conn-disconnected)" });
    const disconnectedComDot = screen.getByText("Com").nextSibling as HTMLElement;
    expect(disconnectedComDot).toHaveStyle({ backgroundColor: "var(--conn-disconnected)" });
  });

  it("colors the Play dot with --conn-accent for Playing|Paused, else --conn-neutral (MotionStateToBrush parity)", () => {
    const { rerender } = render(
      <DeviceHeader device={{ ...DEVICE, motionState: "Playing" }} onBack={() => {}} />,
    );
    const playDot = screen.getByText("Play").nextSibling as HTMLElement;
    expect(playDot).toHaveStyle({ backgroundColor: "var(--conn-accent)" });
    expect(playDot.className).not.toMatch(/bg-green-500/);

    rerender(<DeviceHeader device={{ ...DEVICE, motionState: "Paused" }} onBack={() => {}} />);
    expect(screen.getByText("Play").nextSibling as HTMLElement).toHaveStyle({
      backgroundColor: "var(--conn-accent)",
    });

    rerender(<DeviceHeader device={{ ...DEVICE, motionState: "Stopped" }} onBack={() => {}} />);
    const stoppedPlayDot = screen.getByText("Play").nextSibling as HTMLElement;
    expect(stoppedPlayDot).toHaveStyle({ backgroundColor: "var(--conn-neutral)" });
    expect(stoppedPlayDot.className).not.toMatch(/bg-green-500/);
  });

  it("colors the Relay dot with --conn-danger/--conn-neutral (PowerStatusToDangerBrush parity)", () => {
    const { rerender } = render(
      <DeviceHeader device={{ ...DEVICE, powerStatus: "ON" }} onBack={() => {}} />,
    );
    const relayDot = screen.getByText("Relay").nextSibling as HTMLElement;
    expect(relayDot).toHaveStyle({ backgroundColor: "var(--conn-danger)" });
    expect(relayDot.className).not.toMatch(/bg-green-500/);

    rerender(<DeviceHeader device={{ ...DEVICE, powerStatus: "OFF" }} onBack={() => {}} />);
    expect(screen.getByText("Relay").nextSibling as HTMLElement).toHaveStyle({
      backgroundColor: "var(--conn-neutral)",
    });
  });
});
