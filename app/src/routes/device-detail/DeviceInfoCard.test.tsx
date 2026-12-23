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

const ANSWERED = { firmwareVersion: "2.0.1.5", commLibVersion: "1.0.0.0", deviceKind: 2 };

/** Nothing queried yet — what the card shows before `useDeviceVersion`'s first answer. */
const NO_VERSION: DeviceVersionState = {
  firmwareVersion: null,
  commLibVersion: null,
  deviceKind: null,
  error: null,
  isLoading: false,
  refresh: () => {},
};

describe("DeviceInfoCard", () => {
  it("shows the address", () => {
    render(<DeviceInfoCard device={DEVICE} version={NO_VERSION} />);

    expect(screen.getByText("0x0013A20012345678")).toBeInTheDocument();
  });

  it("groups each version and the device kind with its own label", () => {
    render(<DeviceInfoCard device={DEVICE} version={{ ...NO_VERSION, ...ANSWERED }} />);

    const firmware = screen.getByText("펌웨어 버전").parentElement!;
    const commLib = screen.getByText("통신 라이브러리 버전").parentElement!;
    const kind = screen.getByText("장치 종류").parentElement!;
    expect(firmware).toHaveTextContent(/^펌웨어 버전2\.0\.1\.5$/);
    expect(commLib).toHaveTextContent(/^통신 라이브러리 버전1\.0\.0\.0$/);
    expect(kind).toHaveTextContent(/^장치 종류VD 가상 장치$/);
    expect(kind).toContainElement(screen.getByRole("button", { name: "버전 다시 조회" }));
    expect(screen.queryByText("—")).not.toBeInTheDocument();
    // Siblings under the card, so its `gap-6` separates them like the address.
    expect(firmware.parentElement).toBe(commLib.parentElement);
    expect(firmware.parentElement).toBe(kind.parentElement);
    expect(firmware.parentElement).toHaveClass("gap-6");
  });

  it.each([
    [1, "STM32 실제 장치"],
    [2, "VD 가상 장치"],
    [0, "알 수 없음 (0x00)"],
    [0x7f, "알 수 없음 (0x7F)"],
  ])("names device kind %i as %s", (deviceKind, text) => {
    render(<DeviceInfoCard device={DEVICE} version={{ ...NO_VERSION, ...ANSWERED, deviceKind }} />);

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("keeps the placeholder and puts the device's refusal in a tooltip", () => {
    // A device without `CMD_GET_VERSION 0x07`. No invented version, no toast.
    render(
      <DeviceInfoCard
        device={DEVICE}
        version={{ ...NO_VERSION, error: "Unsupported CMD 0x07 (GetVersion)." }}
      />,
    );

    const placeholders = screen.getAllByText("—");
    expect(placeholders).toHaveLength(3);
    for (const placeholder of placeholders) {
      expect(placeholder).toHaveAttribute(
        "title",
        "지원하지 않는 CMD입니다 (0x07). 장치의 통신 라이브러리 버전을 확인해 주십시오.",
      );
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
