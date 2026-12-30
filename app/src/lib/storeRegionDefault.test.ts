import { beforeEach, describe, expect, it, vi } from "vitest";
import { backendGetStoreDetail } from "@/ipc/backend";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import type { AppSettingsDto } from "@/ipc/AppSettingsDto";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { applyStoreRegionDefault, loadStoreRegion, STORE_REGION_MARKER_KEY } from "./storeRegionDefault";

vi.mock("@/ipc/backend", () => ({ backendGetStoreDetail: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn(), settingsPatch: vi.fn() }));

const detailMock = vi.mocked(backendGetStoreDetail);
const getAppSettingsMock = vi.mocked(getAppSettings);
const settingsPatchMock = vi.mocked(settingsPatch);

function detail(overrides: Partial<BackendStoreDetailDto> = {}): BackendStoreDetailDto {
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

function ping(pingCountryCode: string, pingTimeZoneId: string): AppSettingsDto {
  return { pingCountryCode, pingTimeZoneId } as AppSettingsDto;
}

describe("storeRegionDefault", () => {
  beforeEach(() => {
    localStorage.clear();
    detailMock.mockReset().mockResolvedValue(detail());
    getAppSettingsMock.mockReset().mockResolvedValue(ping("US", "America/New_York"));
    settingsPatchMock.mockReset().mockResolvedValue(ping("KR", "Asia/Seoul"));
    useTimeSyncStore.setState({ timeZoneId: "America/New_York" });
  });

  describe("loadStoreRegion", () => {
    it("resolves the store detail's country and offset", async () => {
      expect(await loadStoreRegion("lab-4f", "")).toEqual({
        countryCode: "KR",
        timeZoneId: "Asia/Seoul",
        offsetMinutes: 540,
      });
      expect(detailMock).toHaveBeenCalledWith("lab-4f");
    });

    it("falls back to the saved country alone when the detail fails", async () => {
      detailMock.mockRejectedValue(new Error("no key"));
      expect(await loadStoreRegion("lab-4f", "jp")).toEqual({
        countryCode: "JP",
        timeZoneId: "Asia/Tokyo",
        offsetMinutes: null,
      });
    });

    it("is null when the detail fails and there is no saved country", async () => {
      detailMock.mockRejectedValue(new Error("offline"));
      expect(await loadStoreRegion("lab-4f", "")).toBeNull();
    });
  });

  describe("applyStoreRegionDefault", () => {
    it("patches settings, updates the time-sync zone and marks the store", async () => {
      const applied = await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "KR" });

      expect(applied).toEqual({ countryCode: "KR", timeZoneId: "Asia/Seoul" });
      expect(settingsPatchMock).toHaveBeenCalledTimes(1);
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "KR", pingTimeZoneId: "Asia/Seoul" });
      expect(useTimeSyncStore.getState().timeZoneId).toBe("Asia/Seoul");
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBe("lab-4f");
    });

    it("does nothing for a store already applied, so a later manual choice stays", async () => {
      localStorage.setItem(STORE_REGION_MARKER_KEY, "lab-4f");

      expect(await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "KR" })).toBeNull();
      expect(detailMock).not.toHaveBeenCalled();
      expect(settingsPatchMock).not.toHaveBeenCalled();
    });

    it("applies again for a different store", async () => {
      localStorage.setItem(STORE_REGION_MARKER_KEY, "old-store");
      detailMock.mockResolvedValue(detail({ storeId: "tokyo", countryCode: "JP", timezone: "Asia/Tokyo" }));

      expect(await applyStoreRegionDefault({ storeId: "tokyo", fallbackCountry: "JP" })).toEqual({
        countryCode: "JP",
        timeZoneId: "Asia/Tokyo",
      });
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBe("tokyo");
    });

    it("marks the store without patching when the settings already match", async () => {
      getAppSettingsMock.mockResolvedValue(ping("KR", "Asia/Seoul"));

      expect(await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "KR" })).not.toBeNull();
      expect(settingsPatchMock).not.toHaveBeenCalled();
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBe("lab-4f");
    });

    it("leaves the marker unset when the store's zone is outside the catalog", async () => {
      // A valid IANA id (UTC+8) with no zone.tab zone, so the picker has no entry for it.
      detailMock.mockResolvedValue(detail({ countryCode: "SG", timezone: "Etc/GMT-8" }));

      expect(await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "SG" })).toBeNull();
      expect(settingsPatchMock).not.toHaveBeenCalled();
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBeNull();
    });

    it("leaves the marker unset when nothing about the store could be loaded, so it retries", async () => {
      detailMock.mockRejectedValue(new Error("offline"));

      expect(await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "" })).toBeNull();
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBeNull();
    });

    it("leaves the marker unset when saving fails", async () => {
      settingsPatchMock.mockRejectedValue(new Error("no tauri"));

      await expect(applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: "KR" })).rejects.toThrow();
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBeNull();
    });

    it.each([
      ["US", "-7"],
      ["US", "-8"],
      ["US", "UTC-8"],
    ])("neither applies nor marks an ambiguous offset (%s %s), winter or summer", async (countryCode, timezone) => {
      detailMock.mockResolvedValue(detail({ countryCode, timezone }));
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        for (const now of ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"]) {
          vi.setSystemTime(new Date(now));
          expect(await applyStoreRegionDefault({ storeId: "lab-4f", fallbackCountry: countryCode })).toBeNull();
        }
      } finally {
        vi.useRealTimers();
      }
      expect(settingsPatchMock).not.toHaveBeenCalled();
      expect(useTimeSyncStore.getState().timeZoneId).toBe("America/New_York");
      expect(localStorage.getItem(STORE_REGION_MARKER_KEY)).toBeNull();
    });

    it("uses a region the caller already loaded instead of fetching again", async () => {
      await applyStoreRegionDefault({
        storeId: "lab-4f",
        fallbackCountry: "KR",
        region: { countryCode: "GB", timeZoneId: "Europe/London", offsetMinutes: 0 },
      });

      expect(detailMock).not.toHaveBeenCalled();
      expect(settingsPatchMock).toHaveBeenCalledWith({ pingCountryCode: "GB", pingTimeZoneId: "Europe/London" });
    });
  });
});
