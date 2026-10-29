import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("committing a listed country code the catalog has no zone for saves the country code alone", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "th" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("TH");
    expect(settingsPatchMock).toHaveBeenCalledTimes(1);
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "TH" });
    expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
  });

  it.each(["ZZ", "XX", "K1", "USA"])(
    "does not persist %s: it stays in the box with the inline error and the zone is untouched",
    async (code) => {
      render(<LocaleSection />);
      const countryCode = await screen.findByLabelText("국가 코드");

      await act(async () => {
        fireEvent.change(countryCode, { target: { value: code } });
        fireEvent.blur(countryCode);
      });

      expect(settingsPatchMock).not.toHaveBeenCalled();
      expect(screen.getByRole("alert")).toHaveTextContent("ISO 3166-1");
      expect(countryCode).toHaveValue(code);
      expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
    },
  );

  it("persists once the invalid entry is corrected, and the error goes away", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "ZZ" } });
      fireEvent.blur(countryCode);
    });
    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "jp" } });
      fireEvent.blur(countryCode);
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(settingsPatchMock).toHaveBeenCalledTimes(1);
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "JP",
      pingTimeZoneId: "Asia/Tokyo",
    });
    expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Tokyo");
  });

  it("persists a country picked from the suggestions by name", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "japan" } });
    });
    await act(async () => {
      // Scoped to the popup: the zone <select>'s own options read "JP 일본 …" too.
      fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: /^JP / }));
    });

    expect(countryCode).toHaveValue("JP");
    expect(settingsPatchMock).toHaveBeenCalledTimes(1);
    expect(settingsPatchMock).toHaveBeenCalledWith({
      pingCountryCode: "JP",
      pingTimeZoneId: "Asia/Tokyo",
    });
  });

  it("flags a stored country code that is not on the list, without rewriting it", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "ZZ" }));
    render(<LocaleSection />);

    expect(await screen.findByLabelText("국가 코드")).toHaveValue("ZZ");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(settingsPatchMock).not.toHaveBeenCalled();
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
