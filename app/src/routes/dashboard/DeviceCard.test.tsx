import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DeviceCard } from "./DeviceCard";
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

describe("DeviceCard", () => {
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

  it("does not navigate when the Play/Stop button is clicked (visual-only, unimplemented)", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route path="/dashboard" element={<DeviceCard device={device} />} />
          <Route path="/devices/:deviceId" element={<div>Detail for 3</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByText("▶ Play"));

    expect(screen.queryByText("Detail for 3")).not.toBeInTheDocument();
  });
});
