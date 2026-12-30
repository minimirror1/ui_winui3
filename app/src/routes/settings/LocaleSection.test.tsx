import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "@/i18n";
import { backendGetSettings, backendGetStoreDetail } from "@/ipc/backend";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import { timeZoneLabel } from "@/lib/regionSearch";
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
    pingMissThreshold: 3,
    pingCountryCode: "KR",
    pingTimeZoneId: "Asia/Seoul",
    scanStartId: 1,
    scanEndId: 10,
    ...overrides,
  };
}

/** The time-zone combobox shows the selected zone as its label ("미국 · 뉴욕 (UTC-5)"). */
const zoneLabel = (timeZoneId: string) => timeZoneLabel(timeZoneId, "ko", new Date())!;

/** Types `query` into the time-zone combobox and clicks the option for `timeZoneId`. */
async function pickZone(query: string, timeZoneId: string) {
  const combobox = screen.getByRole("combobox", { name: "시간대" });
  await act(async () => {
    fireEvent.change(combobox, { target: { value: query } });
  });
  await act(async () => {
    fireEvent.click(within(screen.getByRole("listbox", { name: "시간대 후보" })).getByRole("option", { name: zoneLabel(timeZoneId) }));
  });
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

  it("picking 미국 · 뉴욕 with the keyboard updates the country code and persists both", async () => {
    render(<LocaleSection />);
    const combobox = await screen.findByRole("combobox", { name: "시간대" });

    await act(async () => {
      fireEvent.change(combobox, { target: { value: "미국" } });
    });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent(/^미국 · 뉴욕 \(UTC-[45]\)$/);
    await act(async () => {
      fireEvent.keyDown(combobox, { key: "ArrowDown" });
      fireEvent.keyDown(combobox, { key: "Enter" });
    });

    expect(combobox).toHaveValue(zoneLabel("America/New_York"));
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
    expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("America/New_York"));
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
    expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Singapore"));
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
    expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Seoul"));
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
      expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Seoul"));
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
    expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Tokyo"));
  });

  it("persists a country picked from the suggestions by name", async () => {
    render(<LocaleSection />);
    const countryCode = await screen.findByLabelText("국가 코드");

    await act(async () => {
      fireEvent.change(countryCode, { target: { value: "japan" } });
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: "일본 / Japan / JP" }));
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

  it("lists the current country's zones first, with Korean country and city names, each zone once", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/New_York" }));
    render(<LocaleSection />);
    const combobox = await screen.findByRole("combobox", { name: "시간대" });
    await waitFor(() => expect(combobox).toHaveValue(zoneLabel("America/New_York")));

    await act(async () => {
      fireEvent.keyDown(combobox, { key: "ArrowDown" });
    });

    const names = screen.getAllByRole("option").map((option) => option.textContent ?? "");
    expect(names[0]).toBe(zoneLabel("America/New_York"));
    expect(names.some((name) => /^미국 · 앵커리지 \(UTC-[89]\)$/.test(name))).toBe(true);
    const usCount = names.filter((name) => name.startsWith("미국 · ")).length;
    expect(names.slice(0, usCount).every((name) => name.startsWith("미국 · "))).toBe(true);
    expect(names[usCount]).toBe(zoneLabel("Asia/Seoul")); // then the legacy zones
    expect(new Set(names).size).toBe(names.length);
  });

  it("selecting a zone outside the legacy ten sets its country and persists both", async () => {
    render(<LocaleSection />);
    const combobox = await screen.findByRole("combobox", { name: "시간대" });

    await pickZone("싱가포르", "Asia/Singapore");

    expect(combobox).toHaveValue("싱가포르 (UTC+8)");
    expect(screen.getByLabelText("국가 코드")).toHaveValue("SG");
    expect(settingsPatchMock).toHaveBeenCalledWith({ pingTimeZoneId: "Asia/Singapore", pingCountryCode: "SG" });
    expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Singapore");
  });

  it("reports the hydrated time zone up through onTimeZoneChange", async () => {
    getAppSettingsMock.mockResolvedValue(settings({ pingTimeZoneId: "America/New_York" }));
    const onTimeZoneChange = vi.fn();
    render(<LocaleSection onTimeZoneChange={onTimeZoneChange} />);

    expect(await screen.findByLabelText("시간대")).toHaveValue(zoneLabel("America/New_York"));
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
      expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Seoul"));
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
      expect(warning).toHaveTextContent("매장 지역과 시간대가 다릅니다");
      expect(warning).toHaveTextContent("매장 'LAB_4F' 지역: 대한민국 · UTC+09:00");
      expect(warning).toHaveTextContent(/이 PC 설정: 미국 · UTC-0[45]:00/);
      expect(screen.getByLabelText("국가 코드")).toHaveValue("US");
      expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("America/New_York"));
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

      expect(screen.getByRole("status")).toHaveTextContent("매장 지역과 시간대가 다릅니다");
      expect(useTimeSyncStore.getState().timeZoneId).toBe("America/New_York");
      settingsPatchMock.mockClear();
      getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/New_York" }));

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: APPLY }));
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(countryCode).toHaveValue("KR");
      expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Seoul"));
      expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Seoul");
      expect(settingsPatchMock).toHaveBeenCalledTimes(1);
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "KR", pingTimeZoneId: "Asia/Seoul" });
    });

    it("picking another zone of the store's country but a different offset warns too", async () => {
      render(<LocaleSection />);
      await screen.findByText(INFO);

      await pickZone("도쿄", "Asia/Tokyo");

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
      expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("Asia/Singapore"));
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

  describe("ambiguous store offset", () => {
    const TITLE = "매장 시간대를 확인해야 합니다";
    const MISMATCH = "매장 지역과 시간대가 다릅니다";
    const APPLY = "매장 기준으로 맞추기";

    beforeEach(() => {
      backendSettingsMock.mockResolvedValue(assignedStore({ storeCountryCode: "US" }));
      storeDetailMock.mockResolvedValue(storeDetail({ countryCode: "US", timezone: "-7" }));
      getAppSettingsMock.mockResolvedValue(settings({ pingCountryCode: "US", pingTimeZoneId: "America/Los_Angeles" }));
    });

    it.each([null, "lab-4f"])(
      "asks to pick the zone, without a mismatch warning or apply button, saving nothing (marker %j)",
      async (marker) => {
        if (marker) localStorage.setItem(STORE_REGION_MARKER_KEY, marker);
        render(<LocaleSection />);

        const notice = await screen.findByRole("status");
        expect(notice).toHaveTextContent(TITLE);
        expect(notice).toHaveTextContent("매장 'LAB_4F'의 시간대 값(UTC-07:00)");
        expect(screen.queryByText(MISMATCH)).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: APPLY })).not.toBeInTheDocument();
        expect(screen.getByLabelText("시간대")).toHaveValue(zoneLabel("America/Los_Angeles"));
        expect(settingsPatchMock).not.toHaveBeenCalled();
        expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBe(marker);
      },
    );

    it("still warns about a different country, without the apply button", async () => {
      getAppSettingsMock.mockResolvedValue(settings());
      render(<LocaleSection />);

      expect(await screen.findByText(MISMATCH)).toBeInTheDocument();
      expect(screen.getByText(TITLE)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: APPLY })).not.toBeInTheDocument();
      expect(screen.getByLabelText("국가 코드")).toHaveValue("KR");
      expect(settingsPatchMock).not.toHaveBeenCalled();
    });
  });

  describe("Chinese UI", () => {
    beforeEach(async () => {
      await act(async () => {
        await i18n.changeLanguage("zh");
      });
    });

    afterEach(async () => {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    });

    it("names the store's region and labels zones in Chinese", async () => {
      backendSettingsMock.mockResolvedValue(assignedStore());
      render(<LocaleSection />);

      expect(await screen.findByText("以门店“LAB_4F”为准：韩国 · UTC+09:00")).toBeInTheDocument();
      expect(screen.getByLabelText("国家/地区代码")).toHaveValue("KR");
      expect(screen.getByRole("combobox", { name: "时区" })).toHaveValue(timeZoneLabel("Asia/Seoul", "zh", new Date()));
      expect(timeZoneLabel("Asia/Seoul", "zh", new Date())).toBe("韩国 (UTC+9)");
    });

    it("finds a zone by its Chinese country name and persists it", async () => {
      render(<LocaleSection />);
      const combobox = await screen.findByRole("combobox", { name: "时区" });

      await act(async () => {
        fireEvent.change(combobox, { target: { value: "新加坡" } });
      });
      await act(async () => {
        fireEvent.click(within(screen.getByRole("listbox", { name: "时区候选" })).getByRole("option", { name: "新加坡 (UTC+8)" }));
      });

      expect(combobox).toHaveValue("新加坡 (UTC+8)");
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingTimeZoneId: "Asia/Singapore", pingCountryCode: "SG" });
    });
  });
});
