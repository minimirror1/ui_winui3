import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DeviceCard } from "./DeviceCard";
import { useDeviceStore } from "@/stores/deviceStore";
import { MOTION_PAUSE_GLYPH, MOTION_PLAY_GLYPH } from "@/components/SegoeFluentIcon";
import type { DeviceDto } from "@/ipc/DeviceDto";

const device: DeviceDto = {
  id: 3,
  name: "Dino",
  isConnected: true,
  statusMessage: "Ready",
  motionTotalTimeMs: 65_000,
  motionCurrentTimeMs: 5_000,
  motionState: "Stopped",
  cardStatus: "Ready",
  motionProgress: 5_000 / 65_000,
  powerStatus: "ON",
  hasError: false,
  motorCount: 4,
  addressHex: "0x0013A20012345678",
  motionDataCount: 0,
  motionCreatedAt: null,
};


/** Prefer the real <button> over the card root (which also has role="button"). */
function getPlayStopButton(name: RegExp) {
  return screen.getByRole("button", {
    name: (accessibleName, el) =>
      el.tagName === "BUTTON" && name.test(accessibleName),
  });
}

describe("DeviceCard", () => {
  const playMotion = vi.fn();
  const stopMotion = vi.fn();

  beforeEach(() => {
    playMotion.mockClear();
    stopMotion.mockClear();
    useDeviceStore.setState({ playMotion, stopMotion });
  });

  it("shows the padded id, name, status and motor count", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("03")).toBeInTheDocument();
    expect(screen.getByText("Dino")).toBeInTheDocument();
    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("4 MOTORS")).toBeInTheDocument();
  });

  it("renders motion current/total time zero-padded (TimeSpanToShortStringConverter D2:D2 parity)", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={device} />
      </MemoryRouter>,
    );

    expect(screen.getByText("00:05")).toBeInTheDocument();
    expect(screen.getByText("01:05")).toBeInTheDocument();
    expect(screen.queryByText("1:05")).not.toBeInTheDocument();
  });

  it("navigates to the device detail route when the card is clicked", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route path="/dashboard" element={<DeviceCard device={device} />} />
          <Route path="/devices/:deviceId" element={<div>Detail for 3</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText("Dino"));

    expect(screen.getByText("Detail for 3")).toBeInTheDocument();
  });

  it("does not navigate when the Play/Stop button is clicked", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route path="/dashboard" element={<DeviceCard device={device} />} />
          <Route path="/devices/:deviceId" element={<div>Detail for 3</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(getPlayStopButton(/Play/));

    expect(screen.queryByText("Detail for 3")).not.toBeInTheDocument();
  });

  it("calls deviceStore.playMotion with the device id when the label is Play (Stopped/Paused)", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Stopped" }} />
      </MemoryRouter>,
    );

    fireEvent.click(getPlayStopButton(/Play/));

    expect(playMotion).toHaveBeenCalledWith(3);
    expect(stopMotion).not.toHaveBeenCalled();
  });

  it("calls deviceStore.stopMotion with the device id when the label is Stop (Playing)", () => {
    render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );

    fireEvent.click(getPlayStopButton(/Stop/));

    expect(stopMotion).toHaveBeenCalledWith(3);
    expect(playMotion).not.toHaveBeenCalled();
  });

  it("colors a Ready card with --conn-success, distinct from Playing's --conn-accent", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, cardStatus: "Ready" }} />
      </MemoryRouter>,
    );
    // Status dot is the first 7×7 circle; Com/Relay/Play indicators also use that size but Tailwind classes.
    const readyDot = container.querySelector(".h-\\[7px\\].w-\\[7px\\]") as HTMLElement;
    const readyColor = readyDot.style.backgroundColor;
    expect(readyColor).toBe("var(--conn-success)");

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, cardStatus: "Playing" }} />
      </MemoryRouter>,
    );
    const playingDot = container.querySelector(".h-\\[7px\\].w-\\[7px\\]") as HTMLElement;
    const playingColor = playingDot.style.backgroundColor;
    expect(playingColor).toBe("var(--conn-accent)");
    // Capture colors as strings — React reuses the DOM node, so readyDot.style mutates on rerender.
    expect(playingColor).not.toBe(readyColor);
  });

  it("colors a Fault card with --conn-fault", () => {
    const { container } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, cardStatus: "Fault" }} />
      </MemoryRouter>,
    );
    const dot = container.querySelector(".h-\\[7px\\].w-\\[7px\\]") as HTMLElement;
    expect(dot.style.backgroundColor).toBe("var(--conn-fault)");
  });

  it("colors the Com dot with --conn-connected/--conn-disconnected (BoolToColorBrush parity)", () => {
    // IndicatorRow's `color` prop is required (Phase 41 removed the dead bg-green-500 fallback).
    const { rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: true }} />
      </MemoryRouter>,
    );
    const comDot = screen.getByText("Com").nextSibling as HTMLElement;
    expect(comDot).toHaveStyle({ backgroundColor: "var(--conn-connected)" });
    expect(comDot.className).not.toMatch(/bg-green-500/);

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, isConnected: false }} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Com").nextSibling as HTMLElement).toHaveStyle({
      backgroundColor: "var(--conn-disconnected)",
    });
  });

  it("colors the Relay dot with --conn-success/--conn-neutral (PowerStatusToBrush parity)", () => {
    const { rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, powerStatus: "ON" }} />
      </MemoryRouter>,
    );
    const relayDot = screen.getByText("Relay").nextSibling as HTMLElement;
    expect(relayDot).toHaveStyle({ backgroundColor: "var(--conn-success)" });
    expect(relayDot.className).not.toMatch(/bg-green-500/);

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, powerStatus: "OFF" }} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Relay").nextSibling as HTMLElement).toHaveStyle({
      backgroundColor: "var(--conn-neutral)",
    });
  });

  it("colors the Play dot with --conn-accent for Playing|Paused, else --conn-neutral (MotionStateToBrush parity)", () => {
    // Scoped to the indicator column: the Play/Stop button also renders a literal "Play"/"Stop"
    // text label now that it leads with a SegoeFluentIcon, so an unscoped getByText("Play") would
    // match both the IndicatorRow label and the button label for Stopped/Paused states.
    const { container, rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );
    const indicators = () => within(container.querySelector(".text-right") as HTMLElement);
    const playDot = indicators().getByText("Play").nextSibling as HTMLElement;
    expect(playDot).toHaveStyle({ backgroundColor: "var(--conn-accent)" });
    expect(playDot.className).not.toMatch(/bg-green-500/);

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Paused" }} />
      </MemoryRouter>,
    );
    expect(indicators().getByText("Play").nextSibling as HTMLElement).toHaveStyle({
      backgroundColor: "var(--conn-accent)",
    });

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Stopped" }} />
      </MemoryRouter>,
    );
    const stoppedPlayDot = indicators().getByText("Play").nextSibling as HTMLElement;
    expect(stoppedPlayDot).toHaveStyle({ backgroundColor: "var(--conn-neutral)" });
    expect(stoppedPlayDot.className).not.toMatch(/bg-green-500/);
  });

  it("shows Play for Stopped/Paused and Stop only for Playing (MotionStateToButtonLabelConverter parity)", () => {
    const { rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Stopped" }} />
      </MemoryRouter>,
    );
    expect(getPlayStopButton(/Play/)).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Paused" }} />
      </MemoryRouter>,
    );
    expect(getPlayStopButton(/Play/)).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );
    expect(getPlayStopButton(/Stop/)).toBeInTheDocument();
  });

  it("wires the Play/Stop button icon via SegoeFluentIcon E768/E769, not Unicode ▶/■ (MotionStateToButtonIconConverter parity)", () => {
    const { container, rerender } = render(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Stopped" }} />
      </MemoryRouter>,
    );
    const playButton = getPlayStopButton(/Play/);
    expect(playButton.textContent).toContain(MOTION_PLAY_GLYPH);
    expect(playButton.textContent).not.toContain("▶");
    expect(playButton.textContent).not.toContain("■");

    rerender(
      <MemoryRouter>
        <DeviceCard device={{ ...device, motionState: "Playing" }} />
      </MemoryRouter>,
    );
    const stopButton = getPlayStopButton(/Stop/);
    expect(stopButton.textContent).toContain(MOTION_PAUSE_GLYPH);
    expect(stopButton.textContent).not.toContain("▶");
    expect(stopButton.textContent).not.toContain("■");
    expect(container.textContent).not.toContain("▶");
    expect(container.textContent).not.toContain("■");
  });
});
