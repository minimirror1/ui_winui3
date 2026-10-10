import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getAppSettings, pingPayloadPreview, settingsOpenFile, settingsOpenFolder } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { trafficDemoSetEnabled } from "@/ipc/diagnostics";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { AdvancedSection } from "./AdvancedSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  pingPayloadPreview: vi.fn(),
  settingsOpenFile: vi.fn(),
  settingsOpenFolder: vi.fn(),
}));

vi.mock("@/ipc/diagnostics", () => ({
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const pingPayloadPreviewMock = vi.mocked(pingPayloadPreview);
const settingsOpenFileMock = vi.mocked(settingsOpenFile);
const settingsOpenFolderMock = vi.mocked(settingsOpenFolder);
const trafficDemoSetEnabledMock = vi.mocked(trafficDemoSetEnabled);

function settings(overrides: Partial<AppSettingsDto> = {}): AppSettingsDto {
  return {
    lastComPort: "COM3",
    lastBaudRate: 115_200,
    theme: "Default",
    isVirtualModeEnabled: false,
    isLastPortAutoConnectEnabled: false,
    language: "ko-KR",
    responseTimeoutSeconds: 2,
    isPeriodicPingEnabled: true,
    pingIntervalSeconds: 5,
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: "고급" }));
}

describe("Settings — AdvancedSection", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    pingPayloadPreviewMock.mockReset().mockResolvedValue({ text: "KR 2026-01-01", payloadHex: "01 02" });
    settingsOpenFileMock.mockReset().mockResolvedValue(undefined);
    settingsOpenFolderMock.mockReset().mockResolvedValue(undefined);
    trafficDemoSetEnabledMock.mockReset().mockResolvedValue(undefined);
    act(() => useSerialMonitorStore.getState().reset());
  });

  it("is collapsed by default", () => {
    render(<AdvancedSection />);

    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "설정파일 폴더 열기" })).not.toBeInTheDocument();
  });

  it("opening reveals the settings-file buttons and the virtual-traffic toggle", () => {
    render(<AdvancedSection />);

    open();

    expect(screen.getByRole("button", { name: "설정파일 폴더 열기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "설정파일 열기" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "가상 트래픽 끔" })).toBeInTheDocument();
  });

  it("calls settingsOpenFolder/settingsOpenFile when those buttons are clicked", async () => {
    render(<AdvancedSection />);
    open();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "설정파일 폴더 열기" }));
      fireEvent.click(screen.getByRole("button", { name: "설정파일 열기" }));
    });

    expect(settingsOpenFolderMock).toHaveBeenCalledTimes(1);
    expect(settingsOpenFileMock).toHaveBeenCalledTimes(1);
  });

  it("toggles the virtual-traffic switch and persists it through the serial monitor store", async () => {
    render(<AdvancedSection />);
    open();
    const demoSwitch = screen.getByRole("switch", { name: "가상 트래픽 끔" });
    expect(demoSwitch).toHaveAttribute("aria-checked", "false");

    await act(async () => {
      fireEvent.click(demoSwitch);
    });

    expect(useSerialMonitorStore.getState().isDemoEnabled).toBe(true);
    expect(trafficDemoSetEnabledMock).toHaveBeenCalledWith(true);
  });

  it("fetches and shows the payload preview when opened", async () => {
    render(<AdvancedSection />);

    open();

    expect(await screen.findByText("KR 2026-01-01")).toBeInTheDocument();
    expect(screen.getByText("payload: 01 02")).toBeInTheDocument();
    expect(getAppSettingsMock).toHaveBeenCalledTimes(1);
    expect(pingPayloadPreviewMock).toHaveBeenCalledWith("KR", "Asia/Seoul");
  });
});
