import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { ScanRangeField } from "./ScanRangeField";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  settingsPatch: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const settingsPatchMock = vi.mocked(settingsPatch);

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

describe("Settings — ScanRangeField", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    settingsPatchMock.mockReset().mockImplementation(async (patch) => settings(patch as never));
  });

  it("hydrates the scan range from get_app_settings", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ scanStartId: 3, scanEndId: 50 }));
    render(<ScanRangeField />);

    expect(await screen.findByLabelText("시작 ID")).toHaveValue(3);
    expect(screen.getByLabelText("끝 ID")).toHaveValue(50);
  });

  it("swaps a reversed scan range back into start <= end on blur", async () => {
    render(<ScanRangeField />);
    const start = await screen.findByLabelText("시작 ID");
    const end = screen.getByLabelText("끝 ID");

    await act(async () => {
      fireEvent.change(start, { target: { value: "200" } });
      fireEvent.change(end, { target: { value: "50" } });
      fireEvent.blur(end);
    });

    expect(start).toHaveValue(50);
    expect(end).toHaveValue(200);
    expect(settingsPatchMock).toHaveBeenCalledWith({ scanStartId: 50, scanEndId: 200 });
  });
});
