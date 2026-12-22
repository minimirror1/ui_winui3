import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  getAppSettings,
  pingPayloadPreview,
  settingsOpenFile,
  settingsOpenFolder,
  settingsPatch,
} from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { trafficDemoSetEnabled } from "@/ipc/diagnostics";
import { trafficBackendDemoRecord } from "@/ipc/serverMonitor";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { AdvancedSection } from "./AdvancedSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  pingPayloadPreview: vi.fn(),
  settingsOpenFile: vi.fn(),
  settingsOpenFolder: vi.fn(),
  settingsPatch: vi.fn(),
}));

vi.mock("@/ipc/diagnostics", () => ({
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/ipc/serverMonitor", () => ({
  trafficBackendDemoRecord: vi.fn().mockResolvedValue(undefined),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const pingPayloadPreviewMock = vi.mocked(pingPayloadPreview);
const settingsOpenFileMock = vi.mocked(settingsOpenFile);
const settingsOpenFolderMock = vi.mocked(settingsOpenFolder);
const settingsPatchMock = vi.mocked(settingsPatch);
const trafficDemoSetEnabledMock = vi.mocked(trafficDemoSetEnabled);
const trafficBackendDemoRecordMock = vi.mocked(trafficBackendDemoRecord);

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
    pingMissThreshold: 3,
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

describe("Diagnostics — AdvancedSection", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    pingPayloadPreviewMock.mockReset().mockResolvedValue({ text: "KR 2026-01-01", payloadHex: "01 02" });
    settingsOpenFileMock.mockReset().mockResolvedValue(undefined);
    settingsOpenFolderMock.mockReset().mockResolvedValue(undefined);
    settingsPatchMock.mockReset().mockImplementation(async (patch) => settings(patch as never));
    trafficDemoSetEnabledMock.mockReset().mockResolvedValue(undefined);
    trafficBackendDemoRecordMock.mockReset().mockResolvedValue(undefined);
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

  it("hydrates the response timeout and PING interval from get_app_settings", async () => {
    getAppSettingsMock.mockResolvedValue(
      settings({ responseTimeoutSeconds: 3.5, pingIntervalSeconds: 7 }),
    );
    render(<AdvancedSection />);
    open();

    expect(await screen.findByLabelText("응답 타임아웃")).toHaveValue(3.5);
    expect(screen.getByLabelText("PING 주기")).toHaveValue(7);
  });

  it("clamps the response timeout to [0.1, 60] and rounds to one decimal on blur", async () => {
    render(<AdvancedSection />);
    open();
    const input = await screen.findByLabelText("응답 타임아웃");

    await act(async () => {
      fireEvent.change(input, { target: { value: "99.37" } });
      fireEvent.blur(input);
    });

    expect(input).toHaveValue(60);
    expect(settingsPatchMock).toHaveBeenCalledWith({ responseTimeoutSeconds: 60 });
  });

  it("clamps the ping interval below the minimum up to 0.1", async () => {
    render(<AdvancedSection />);
    open();
    const input = await screen.findByLabelText("PING 주기");

    await act(async () => {
      fireEvent.change(input, { target: { value: "0" } });
      fireEvent.blur(input);
    });

    expect(input).toHaveValue(0.1);
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingIntervalSeconds: 0.1 });
  });

  it("hydrates the missed-PING threshold and persists it as a whole number within 1-20", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingMissThreshold: 7 }));
    render(<AdvancedSection />);
    open();
    const input = await screen.findByLabelText("연결 끊김 판정 횟수");
    await vi.waitFor(() => expect(input).toHaveValue(7));

    for (const [typed, saved] of [["99", 20], ["0", 1], ["4.6", 5]] as const) {
      await act(async () => {
        fireEvent.change(input, { target: { value: typed } });
        fireEvent.blur(input);
      });

      expect(input).toHaveValue(saved);
      expect(settingsPatchMock).toHaveBeenLastCalledWith({ pingMissThreshold: saved });
    }
  });

  it("toggling periodic PING persists the new value", async () => {
    render(<AdvancedSection />);
    open();
    const toggle = await screen.findByLabelText("주기 PING");

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(settingsPatchMock).toHaveBeenCalledWith({ isPeriodicPingEnabled: false });
  });

  it("데모 트래픽 추가 is only visible when opened and calls trafficBackendDemoRecord", async () => {
    render(<AdvancedSection />);

    expect(screen.queryByRole("button", { name: "데모 트래픽 추가" })).not.toBeInTheDocument();

    open();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "데모 트래픽 추가" }));
    });

    expect(trafficBackendDemoRecordMock).toHaveBeenCalledTimes(1);
  });
});
