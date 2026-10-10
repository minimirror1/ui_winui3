import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import { LocaleSection } from "./LocaleSection";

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
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

describe("Settings — LocaleSection", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    settingsPatchMock.mockReset().mockImplementation(async (patch) => settings(patch as never));
  });

  it("hydrates the country code from get_app_settings", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US" }));
    render(<LocaleSection />);

    expect(await screen.findByLabelText("국가 코드")).toHaveValue("US");
  });

  it("selecting a time zone updates the country code and persists both", async () => {
    render(<LocaleSection />);
    const select = await screen.findByLabelText("시간대");

    await act(async () => {
      fireEvent.change(select, { target: { value: "America/New_York" } });
    });

    expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingTimeZoneId: "America/New_York",
      pingCountryCode: "US",
    });
  });

  it("committing a country code upper-cases it and selects that country's first time zone", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "us" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("US");
    expect(screen.getByLabelText("시간대")).toHaveValue("America/New_York");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "US",
      pingTimeZoneId: "America/New_York",
    });
  });

  it("committing a country code the catalog has no zone for saves the country code alone", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "ZZ" } });
      fireEvent.blur(countryCode);
    });

    expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "ZZ" });
    expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
  });

  it("committing an invalid country code normalizes it to KR and its time zone", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "USA" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("KR");
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "KR",
      pingTimeZoneId: "Asia/Seoul",
    });
  });

  it("shows localized country names in the time-zone options (ko UI)", async () => {
    render(<LocaleSection />);

    expect(await screen.findByRole("option", { name: /^KR 대한민국/ })).toBeInTheDocument();
  });

  it("reports the hydrated time zone up through onTimeZoneChange", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingTimeZoneId: "America/New_York" }));
    const onTimeZoneChange = vi.fn();
    render(<LocaleSection onTimeZoneChange={onTimeZoneChange} />);

    expect(await screen.findByLabelText("시간대")).toHaveValue("America/New_York");
    expect(onTimeZoneChange).toHaveBeenCalledWith("America/New_York");
  });
});
