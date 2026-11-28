import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { backendGetSettings, backendGetStoreDetail } from "@/ipc/backend";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import { STORE_REGION_MARKER_KEY } from "@/lib/storeRegionDefault";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { LocaleSection } from "./LocaleSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
  settingsPatch: vi.fn(),
}));
vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendGetStoreDetail: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);
const settingsPatchMock = vi.mocked(settingsPatch);
const backendSettingsMock = vi.mocked(backendGetSettings);
const storeDetailMock = vi.mocked(backendGetStoreDetail);

function assignedStore(overrides: Partial<BackendSettingsDto> = {}): BackendSettingsDto {
  return {
    isSyncEnabled: true,
    baseUrl: "https://store.invalid",
    bearerToken: "",
    storeId: "lab-4f",
    storeName: "LAB_4F",
    storeCountryCode: "KR",
    pcId: "pc-1",
    pcName: "Counter",
    softwareVersion: "1.1.20",
    deviceObjectMappings: [],
    serverObjects: [],
    syncIntervalSeconds: 5,
    ...overrides,
  };
}

function storeDetail(overrides: Partial<BackendStoreDetailDto> = {}): BackendStoreDetailDto {
  return {
    storeId: "lab-4f",
    storeName: "LAB_4F",
    countryCode: "KR",
    pcs: [],
    address: null,
    latitude: null,
    longitude: null,
    timezone: "9",
    ...overrides,
  };
}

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
    localStorage.clear();
    getAppSettingsMock.mockReset().mockResolvedValue(settings());
    settingsPatchMock.mockReset().mockImplementation(async (patch) => settings(patch as never));
    backendSettingsMock.mockReset().mockResolvedValue(assignedStore({ storeId: "", storeName: "", storeCountryCode: "" }));
    storeDetailMock.mockReset().mockResolvedValue(storeDetail());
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

  it("committing a country outside the legacy ten selects its tzdata zone and persists both", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "sg" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("SG");
    expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Singapore");
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "SG", pingTimeZoneId: "Asia/Singapore" });
  });

  it("committing a listed country code the catalog has no zone for saves the country code alone", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    // Bouvet Island: on the ISO list, but no zone.tab zone.
    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "bv" } });
      fireEvent.blur(countryCode);
    });

    expect(countryCode).toHaveValue("BV");
    expect(settingsPatchMock).toHaveBeenCalledTimes(1);
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "BV" });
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

  it("groups the zones: the current country's first, then every other zone once, with city names for multi-zone countries", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/New_York" }));
    render(<LocaleSection />);
    const select = await screen.findByLabelText("시간대");
    await waitFor(() => expect(select).toHaveValue("America/New_York"));

    const [current, others] = within(select).getAllByRole("group");
    expect(current).toHaveAttribute("label", "현재 국가");
    expect(others).toHaveAttribute("label", "다른 시간대");

    const currentNames = within(current).getAllByRole("option").map((option) => option.textContent);
    // Legacy labels are unchanged; the other US zones name their city.
    expect(currentNames[0]).toMatch(/^US 미국 UTC-0[45]:00$/);
    expect(currentNames.some((name) => /^US 미국 · Anchorage UTC-0[89]:00$/.test(name ?? ""))).toBe(true);
    expect(currentNames.every((name) => name?.startsWith("US "))).toBe(true);

    const otherOptions = within(others).getAllByRole("option");
    expect(otherOptions.some((option) => option.textContent?.startsWith("US "))).toBe(false);
    expect(within(others).getByRole("option", { name: "SG 싱가포르 UTC+08:00" })).toHaveValue("Asia/Singapore");
    const allValues = within(select).getAllByRole("option").map((option) => (option as HTMLOptionElement).value);
    expect(new Set(allValues).size).toBe(allValues.length);
  });

  it("selecting a zone outside the legacy ten sets its country and persists both", async () => {
    render(<LocaleSection />);
    const select = await screen.findByLabelText("시간대");

    await act(async () => {
      fireEvent.change(select, { target: { value: "Asia/Singapore" } });
    });

    expect(select).toHaveValue("Asia/Singapore");
    expect(screen.getByLabelText("국가 코드")).toHaveValue("SG");
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingTimeZoneId: "Asia/Singapore", pingCountryCode: "SG" });
    expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Singapore");
  });

  it("reports the hydrated time zone up through onTimeZoneChange", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingTimeZoneId: "America/New_York" }));
    const onTimeZoneChange = vi.fn();
    render(<LocaleSection onTimeZoneChange={onTimeZoneChange} />);

    expect(await screen.findByLabelText("시간대")).toHaveValue("America/New_York");
    expect(onTimeZoneChange).toHaveBeenCalledWith("America/New_York");
  });

  describe("assigned store region", () => {
    const INFO = "매장 'LAB_4F' 기준: 대한민국 · UTC+09:00";
    const APPLY = "매장 기준으로 맞추기";

    beforeEach(() => {
      backendSettingsMock.mockResolvedValue(assignedStore());
      getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/New_York" }));
      useTimeSyncStore.setState({ timeZoneId: "America/New_York" });
    });

    it("applies the store's country and zone once by default and names the store, without a warning", async () => {
      render(<LocaleSection />);

      expect(await screen.findByText(INFO)).toBeInTheDocument();
      expect(screen.getByLabelText("국가 코드")).toHaveValue("KR");
      expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
      expect(settingsPatchMock).toHaveBeenCalledTimes(1);
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "KR", pingTimeZoneId: "Asia/Seoul" });
      expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Seoul");
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBe("lab-4f");
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("once applied for this store, a saved manual choice stays and the warning shows instead", async () => {
      localStorage.setItem(STORE_REGION_MARKER_KEY, "lab-4f");
      render(<LocaleSection />);

      const warning = await screen.findByRole("status");
      expect(warning).toHaveTextContent("매장 지역과 시간대가 달라요");
      expect(warning).toHaveTextContent("매장 'LAB_4F' 지역: 대한민국 · UTC+09:00");
      expect(warning).toHaveTextContent(/이 PC 설정: 미국 · UTC-0[45]:00/);
      expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
      expect(screen.getByLabelText("시간대")).toHaveValue("America/New_York");
      expect(settingsPatchMock).not.toHaveBeenCalled();
    });

    it("a manual change away from the store's region warns live; 매장 기준으로 맞추기 restores it and clears the warning", async () => {
      render(<LocaleSection />);
      await screen.findByText(INFO);
      const countryCode = screen.getByLabelText("국가 코드");

      await act(async () => {
        fireEvent.change(countryCode, { target: { value: "us" } });
        fireEvent.blur(countryCode);
      });

      expect(screen.getByRole("status")).toHaveTextContent("매장 지역과 시간대가 달라요");
      expect(useTimeSyncStore.getState().timeZoneId).toBe("America/New_York");
      settingsPatchMock.mockClear();
      getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/New_York" }));

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: APPLY }));
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(countryCode).toHaveValue("KR");
      expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Seoul");
      expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Seoul");
      expect(settingsPatchMock).toHaveBeenCalledTimes(1);
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "KR", pingTimeZoneId: "Asia/Seoul" });
    });

    it("picking another zone of the store's country but a different offset warns too", async () => {
      render(<LocaleSection />);
      await screen.findByText(INFO);

      await act(async () => {
        fireEvent.change(screen.getByLabelText("시간대"), { target: { value: "Asia/Tokyo" } });
      });

      // JP + UTC+9: the offset matches, the country does not.
      expect(screen.getByRole("status")).toHaveTextContent("이 PC 설정: 일본 · UTC+09:00");
      expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Tokyo");
    });

    it("typing in the country box does not warn before the code is committed", async () => {
      render(<LocaleSection />);
      await screen.findByText(INFO);

      await act(async () => {
        fireEvent.change(screen.getByLabelText("국가 코드"), { target: { value: "U" } });
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("without a store there is no store line, no warning, and nothing is saved on mount", async () => {
      backendSettingsMock.mockResolvedValue(assignedStore({ storeId: "", storeName: "", storeCountryCode: "" }));
      render(<LocaleSection />);

      expect(await screen.findByLabelText("국가 코드")).toHaveValue("US");
      await waitFor(() => expect(backendSettingsMock).toHaveBeenCalled());
      expect(storeDetailMock).not.toHaveBeenCalled();
      expect(screen.queryByText(/매장 '/)).not.toBeInTheDocument();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(settingsPatchMock).not.toHaveBeenCalled();
    });

    it("falls back to the saved store country when the store detail can't be read", async () => {
      storeDetailMock.mockRejectedValue(new Error("offline"));
      render(<LocaleSection />);

      expect(await screen.findByText(INFO)).toBeInTheDocument();
      expect(screen.getByLabelText("국가 코드")).toHaveValue("KR");
      expect(settingsPatchMock).toHaveBeenCalledTimes(1);
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "KR", pingTimeZoneId: "Asia/Seoul" });
    });

    it("a Singapore store's zone is applied by default, without a warning", async () => {
      storeDetailMock.mockResolvedValue(storeDetail({ countryCode: "SG", timezone: "Asia/Singapore" }));
      render(<LocaleSection />);

      expect(await screen.findByText("매장 'LAB_4F' 기준: 싱가포르 · UTC+08:00")).toBeInTheDocument();
      expect(screen.getByLabelText("국가 코드")).toHaveValue("SG");
      expect(screen.getByLabelText("시간대")).toHaveValue("Asia/Singapore");
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "SG", pingTimeZoneId: "Asia/Singapore" });
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("a store zone outside the catalog is not applied: store line and warning, but no apply button", async () => {
      // `Etc/GMT-8` is a valid IANA id (UTC+8) with no zone.tab zone, so no picker entry.
      storeDetailMock.mockResolvedValue(storeDetail({ countryCode: "SG", timezone: "Etc/GMT-8" }));
      render(<LocaleSection />);

      expect(await screen.findByText("매장 'LAB_4F' 기준: 싱가포르 · UTC+08:00")).toBeInTheDocument();
      expect(screen.getByRole("status")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: APPLY })).not.toBeInTheDocument();
      expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
      expect(settingsPatchMock).not.toHaveBeenCalled();
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBeNull();
    });
  });
});
