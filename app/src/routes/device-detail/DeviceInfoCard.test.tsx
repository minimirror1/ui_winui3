import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DeviceInfoCard } from "./DeviceInfoCard";
import { makeDevice } from "@/test/fixtures";
import type { DeviceVersionState } from "./useDeviceVersion";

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

/** Nothing queried yet — what the card shows before `useDeviceVersion`'s first answer. */
const NO_VERSION: DeviceVersionState = {
  firmwareVersion: null,
  protocolVersion: null,
  error: null,
  isLoading: false,
  refresh: () => {},
};

describe("DeviceInfoCard", () => {
  it("shows the address", () => {
    render(<DeviceInfoCard device={DEVICE} version={NO_VERSION} />);

    expect(screen.getByText("0x0013A20012345678")).toBeInTheDocument();
  });

  it("shows both version strings once the query has answered", () => {
    render(
      <DeviceInfoCard
        device={DEVICE}
        version={{ ...NO_VERSION, firmwareVersion: "1.0.0.0", protocolVersion: "1.1.17.0" }}
      />,
    );

    expect(screen.getByText("펌웨어 버전")).toBeInTheDocument();
    expect(screen.getByText("1.0.0.0")).toBeInTheDocument();
    expect(screen.getByText("XBee 프로토콜 버전")).toBeInTheDocument();
    expect(screen.getByText("1.1.17.0")).toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("groups each version with its own label, apart from the other version", () => {
    render(
      <DeviceInfoCard
        device={DEVICE}
        version={{ ...NO_VERSION, firmwareVersion: "1.0.0.0", protocolVersion: "1.1.17.0" }}
      />,
    );

    const firmware = screen.getByText("펌웨어 버전").parentElement!;
    const protocol = screen.getByText("XBee 프로토콜 버전").parentElement!;
    expect(firmware).toHaveTextContent(/^펌웨어 버전1\.0\.0\.0$/);
    expect(protocol).toHaveTextContent(/^XBee 프로토콜 버전1\.1\.17\.0$/);
    expect(protocol).toContainElement(screen.getByRole("button", { name: "버전 다시 조회" }));
    // Siblings under the card, so its `gap-6` separates them like the address.
    expect(firmware.parentElement).toBe(protocol.parentElement);
    expect(firmware.parentElement).toHaveClass("gap-6");
  });

  it("keeps the placeholder and puts the device's refusal in a tooltip", () => {
    // A board that predates `CMD_GET_VERSION 0x07`. No invented version, no toast.
    render(
      <DeviceInfoCard
        device={DEVICE}
        version={{ ...NO_VERSION, error: "Device did not recognize the command." }}
      />,
    );

    const placeholders = screen.getAllByText("—");
    expect(placeholders).toHaveLength(2);
    for (const placeholder of placeholders) {
      expect(placeholder).toHaveAttribute("title", "Device did not recognize the command.");
    }
  });

  it("gives the icon-only refresh button a 24×24 hit target (q10-c6-2, was 20px)", () => {
    render(<DeviceInfoCard device={DEVICE} version={NO_VERSION} />);

    expect(screen.getByRole("button", { name: "버전 다시 조회" })).toHaveClass("h-6", "w-6");
  });

  it("re-queries when the version refresh button is clicked", () => {
    const refresh = vi.fn();
    render(<DeviceInfoCard device={DEVICE} version={{ ...NO_VERSION, refresh }} />);

    fireEvent.click(screen.getByRole("button", { name: "버전 다시 조회" }));

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("disables the version refresh button while a query is in flight", () => {
    const refresh = vi.fn();
    render(
      <DeviceInfoCard device={DEVICE} version={{ ...NO_VERSION, isLoading: true, refresh }} />,
    );

    expect(screen.getByRole("button", { name: "버전 다시 조회" })).toBeDisabled();
  });
});
