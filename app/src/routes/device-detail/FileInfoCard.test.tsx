import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { FileInfoCard } from "./FileInfoCard";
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
  motionCreatedAt: "2026-05-11T10:00:00Z",
};

describe("FileInfoCard", () => {
  it("shows the formatted duration and created-at when the device has them", () => {
    render(<FileInfoCard device={DEVICE} />);

    expect(screen.getByText("00:01:05")).toBeInTheDocument();
    expect(screen.getByText("2026-05-11 10:00:00")).toBeInTheDocument();
  });

  it("shows the translated 알 수 없음 placeholder, not the English literal, when unavailable", () => {
    render(<FileInfoCard device={{ ...DEVICE, motionTotalTimeMs: 0, motionCreatedAt: null }} />);

    expect(screen.getAllByText("알 수 없음")).toHaveLength(2);
    expect(screen.queryByText("Unavailable")).not.toBeInTheDocument();
  });

  it("shows 알 수 없음 for both fields when there is no device", () => {
    render(<FileInfoCard device={null} />);

    expect(screen.getAllByText("알 수 없음")).toHaveLength(2);
  });
});
