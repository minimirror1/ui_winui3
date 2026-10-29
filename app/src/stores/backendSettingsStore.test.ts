import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiKeyGetPresence,
  apiKeySet,
  backendCompare,
  backendGetSettings,
  backendGetStoreDetail,
  backendGetStoreList,
  backendSaveSettings,
} from "@/ipc/backend";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import { deferred } from "@/test/fixtures";
import { backendSettingsInitialState, useBackendSettingsStore } from "./backendSettingsStore";

function settingsDto(overrides: Partial<BackendSettingsDto> = {}): BackendSettingsDto {
  return {
    isSyncEnabled: true,
    baseUrl: "",
    bearerToken: "",
    storeId: "",
    storeName: "",
    storeCountryCode: "",
    pcId: "",
    pcName: "",
    softwareVersion: "",
    deviceObjectMappings: [],
    serverObjects: [],
    syncIntervalSeconds: 5,
    ...overrides,
  };
}

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
}));

const getSettings = vi.mocked(backendGetSettings);
const getStoreList = vi.mocked(backendGetStoreList);
const getStoreDetail = vi.mocked(backendGetStoreDetail);
const compareMock = vi.mocked(backendCompare);
const saveSettings = vi.mocked(backendSaveSettings);
const apiKeyPresence = vi.mocked(apiKeyGetPresence);
const apiKeySetMock = vi.mocked(apiKeySet);

describe("backendSettingsStore — server-selection cascade", () => {
  beforeEach(() => {
    getSettings.mockReset();
    getStoreList.mockReset();
    getStoreDetail.mockReset();
    compareMock.mockReset();
    saveSettings.mockReset();
    apiKeyPresence.mockReset();
    apiKeySetMock.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("ignores a stale store-list response superseded by a newer country selection", async () => {
    const first = deferred<Awaited<ReturnType<typeof backendGetStoreList>>>();
    const second = deferred<Awaited<ReturnType<typeof backendGetStoreList>>>();
    getStoreList.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const krPromise = useBackendSettingsStore.getState().selectCountryCode("KR");
    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("loadingStores");

    const jpPromise = useBackendSettingsStore.getState().selectCountryCode("JP");
    expect(useBackendSettingsStore.getState().selectedCountryCode).toBe("JP");

    // The stale KR fetch resolves after JP has already superseded it.
    first.resolve([{ storeId: "kr-1", storeName: "Seoul", countryCode: "KR" }]);
    await krPromise;

    expect(useBackendSettingsStore.getState().selectedCountryCode).toBe("JP");
    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("loadingStores");
    expect(useBackendSettingsStore.getState().storeList).toEqual([]);

    second.resolve([{ storeId: "jp-1", storeName: "Tokyo", countryCode: "JP" }]);
    await jpPromise;

    expect(useBackendSettingsStore.getState().storeList).toEqual([
      { storeId: "jp-1", storeName: "Tokyo", countryCode: "JP" },
    ]);
    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("storesLoaded");
  });

  it("reports an empty store list as a success, not an error", async () => {
    getStoreList.mockResolvedValue([]);

    await useBackendSettingsStore.getState().selectCountryCode("KR");

    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("storesLoaded");
    expect(useBackendSettingsStore.getState().cascadeMessage).toBe(
      "해당 국가에 등록된 스토어가 없습니다.",
    );
  });

  it("surfaces a transport failure as an explicit error state", async () => {
    getStoreList.mockRejectedValue(new Error("network unreachable"));

    await useBackendSettingsStore.getState().selectCountryCode("KR");

    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("error");
    expect(useBackendSettingsStore.getState().cascadeMessage).toBe("network unreachable");
  });

  it("ignores a stale store-detail response superseded by a newer store selection", async () => {
    const first = deferred<Awaited<ReturnType<typeof backendGetStoreDetail>>>();
    const second = deferred<Awaited<ReturnType<typeof backendGetStoreDetail>>>();
    getStoreDetail.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const aPromise = useBackendSettingsStore.getState().selectStore("store-a");
    const bPromise = useBackendSettingsStore.getState().selectStore("store-b");

    first.resolve({
      storeId: "store-a",
      storeName: "A",
      countryCode: "KR",
      pcs: [],
      address: null,
      latitude: null,
      longitude: null,
      timezone: null,
    });
    await aPromise;
    expect(useBackendSettingsStore.getState().selectedStoreId).toBe("store-b");
    expect(useBackendSettingsStore.getState().storeDetail).toBeNull();

    second.resolve({
      storeId: "store-b",
      storeName: "B",
      countryCode: "KR",
      pcs: [],
      address: null,
      latitude: null,
      longitude: null,
      timezone: null,
    });
    await bPromise;
    expect(useBackendSettingsStore.getState().storeDetail?.storeId).toBe("store-b");
    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("detailLoaded");
  });
});

describe("backendSettingsStore — save / API key", () => {
  beforeEach(() => {
    getSettings.mockReset();
    saveSettings.mockReset();
    apiKeyPresence.mockReset();
    apiKeySetMock.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("never stores the API key itself — only the presence flag `setApiKey` resolves to", async () => {
    apiKeySetMock.mockResolvedValue(true);

    await useBackendSettingsStore.getState().setApiKey("super-secret-key");

    const state = useBackendSettingsStore.getState();
    expect(state.apiKeyPresent).toBe(true);
    expect(JSON.stringify(state)).not.toContain("super-secret-key");
  });

  it("reports a failed PC-metadata sync with a friendly message, keeping the raw detail", async () => {
    saveSettings.mockResolvedValue({
      settings: settingsDto({ storeId: "s1", pcId: "p1" }),
      pcSyncOk: false,
      pcSyncMessage: '{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}',
    });
    useBackendSettingsStore.setState({ storeId: "s1", pcId: "p1" });

    await useBackendSettingsStore.getState().save();

    const state = useBackendSettingsStore.getState();
    expect(state.localStatusMessage).toBe(
      "저장했지만 PC metadata 보고에 실패했습니다. 인증에 실패했습니다. API 키 또는 Bearer 토큰을 확인하세요.",
    );
    expect(state.localStatusDetail).toBe('{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}');
    expect(state.saving).toBe(false);
  });

  it("setBackendTasksAllowed just flips the Phase 10 gate flag", () => {
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(false);
    useBackendSettingsStore.getState().setBackendTasksAllowed(true);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(true);
  });

  it("saveObjectMappings persists the new mappings and refreshes the local status message", async () => {
    saveSettings.mockResolvedValue({
      settings: settingsDto({ deviceObjectMappings: [{ deviceId: 3, objectId: "obj-1" }] }),
      pcSyncOk: null,
      pcSyncMessage: null,
    });

    await useBackendSettingsStore.getState().saveObjectMappings([{ deviceId: 3, objectId: "obj-1" }]);

    expect(useBackendSettingsStore.getState().deviceObjectMappings).toEqual([
      { deviceId: 3, objectId: "obj-1" },
    ]);
    expect(useBackendSettingsStore.getState().localStatusMessage).toBe("오브제 매핑을 저장했습니다.");
  });
});

describe("backendSettingsStore — applyRegistrationResult", () => {
  beforeEach(() => {
    getStoreList.mockReset();
    getStoreDetail.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("selects the country, store, and PC the wizard just resolved", async () => {
    getStoreList.mockResolvedValue([{ storeId: "store-1", storeName: "Gentle Store", countryCode: "KR" }]);
    getStoreDetail.mockResolvedValue({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: "KR",
      pcs: [{ pcId: "pc-1", pcName: "PC-1", swVersion: "1.0.0", objects: [] }],
      address: null,
      latitude: null,
      longitude: null,
      timezone: null,
    });

    await useBackendSettingsStore.getState().applyRegistrationResult({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: "KR",
      pcId: "pc-1",
      pcName: "PC-1",
      objectId: "obj-1",
      objectName: "Arm",
    });

    const state = useBackendSettingsStore.getState();
    expect(state.selectedCountryCode).toBe("KR");
    expect(state.selectedStoreId).toBe("store-1");
    expect(state.selectedPcId).toBe("pc-1");
    expect(state.cascadeStatus).toBe("detailLoaded");
  });

  it("reports an error when the result has no country code", async () => {
    await useBackendSettingsStore.getState().applyRegistrationResult({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: null,
      pcId: "pc-1",
      pcName: "PC-1",
      objectId: "obj-1",
      objectName: "Arm",
    });

    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("error");
    expect(useBackendSettingsStore.getState().cascadeMessage).toBe(
      "등록 결과에 CountryCode가 없어 스토어 목록을 갱신할 수 없습니다.",
    );
    expect(getStoreList).not.toHaveBeenCalled();
  });

  it("reports an error when the resolved store isn't in the freshly-fetched list", async () => {
    getStoreList.mockResolvedValue([{ storeId: "other-store", storeName: "Other", countryCode: "KR" }]);

    await useBackendSettingsStore.getState().applyRegistrationResult({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: "KR",
      pcId: "pc-1",
      pcName: "PC-1",
      objectId: "obj-1",
      objectName: "Arm",
    });

    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("error");
    expect(useBackendSettingsStore.getState().cascadeMessage).toBe(
      "등록된 스토어를 목록에서 찾을 수 없습니다.",
    );
  });
});

describe("backendSettingsStore — country allowlist", () => {
  beforeEach(() => {
    getStoreList.mockReset();
    getStoreDetail.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  const registrationResult = (countryCode: string | null) => ({
    storeId: "store-1",
    storeName: "Gentle Store",
    countryCode,
    pcId: "pc-1",
    pcName: "PC-1",
    objectId: "obj-1",
    objectName: "Arm",
  });

  it.each(["ZZ", "XX", "K1", "KOR", "UK", " "])(
    "selectCountryCode(%j) is not a country: no fetch, state untouched",
    async (code) => {
      await useBackendSettingsStore.getState().selectCountryCode(code);

      expect(getStoreList).not.toHaveBeenCalled();
      const state = useBackendSettingsStore.getState();
      expect(state.selectedCountryCode).toBe("");
      expect(state.cascadeStatus).toBe("idle");
      expect(state.cascadeMessage).toBe("");
    },
  );

  it("leaves a current selection, its stores and its status alone when handed an unknown code", async () => {
    getStoreList.mockResolvedValue([{ storeId: "kr-1", storeName: "Seoul", countryCode: "KR" }]);
    await useBackendSettingsStore.getState().selectCountryCode("KR");

    await useBackendSettingsStore.getState().selectCountryCode("ZZ");

    expect(getStoreList).toHaveBeenCalledTimes(1);
    const state = useBackendSettingsStore.getState();
    expect(state.selectedCountryCode).toBe("KR");
    expect(state.cascadeStatus).toBe("storesLoaded");
    expect(state.storeList).toEqual([{ storeId: "kr-1", storeName: "Seoul", countryCode: "KR" }]);
  });

  it("does not let an unknown code supersede an in-flight fetch for a valid one", async () => {
    const pending = deferred<Awaited<ReturnType<typeof backendGetStoreList>>>();
    getStoreList.mockReturnValueOnce(pending.promise);
    const krPromise = useBackendSettingsStore.getState().selectCountryCode("KR");

    await useBackendSettingsStore.getState().selectCountryCode("ZZ");
    pending.resolve([{ storeId: "kr-1", storeName: "Seoul", countryCode: "KR" }]);
    await krPromise;

    expect(useBackendSettingsStore.getState().cascadeStatus).toBe("storesLoaded");
    expect(useBackendSettingsStore.getState().storeList).toHaveLength(1);
  });

  it("fetches with the canonical upper-case code", async () => {
    getStoreList.mockResolvedValue([]);

    await useBackendSettingsStore.getState().selectCountryCode("th");

    expect(getStoreList).toHaveBeenCalledWith("TH");
    expect(useBackendSettingsStore.getState().selectedCountryCode).toBe("TH");
  });

  it("an empty code still clears the cascade, without a fetch", async () => {
    getStoreList.mockResolvedValue([{ storeId: "kr-1", storeName: "Seoul", countryCode: "KR" }]);
    await useBackendSettingsStore.getState().selectCountryCode("KR");

    await useBackendSettingsStore.getState().selectCountryCode("");

    expect(getStoreList).toHaveBeenCalledTimes(1);
    const state = useBackendSettingsStore.getState();
    expect(state.selectedCountryCode).toBe("");
    expect(state.cascadeStatus).toBe("idle");
    expect(state.storeList).toEqual([]);
  });

  it("applyRegistrationResult does not look up a country that is not on the list", async () => {
    await useBackendSettingsStore.getState().applyRegistrationResult(registrationResult("ZZ"));

    expect(getStoreList).not.toHaveBeenCalled();
    const state = useBackendSettingsStore.getState();
    expect(state.selectedCountryCode).toBe("");
    expect(state.cascadeStatus).toBe("error");
    expect(state.cascadeMessage).toBe(
      "등록 결과의 CountryCode가 ISO 3166-1 국가 코드가 아니어서 스토어 목록을 갱신할 수 없습니다.",
    );
  });

  it("applyRegistrationResult selects and fetches the canonical form of a listed code", async () => {
    getStoreList.mockResolvedValue([{ storeId: "store-1", storeName: "Gentle Store", countryCode: "KR" }]);
    getStoreDetail.mockResolvedValue({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: "KR",
      pcs: [],
      address: null,
      latitude: null,
      longitude: null,
      timezone: null,
    });

    await useBackendSettingsStore.getState().applyRegistrationResult(registrationResult(" kr"));

    expect(getStoreList).toHaveBeenCalledWith("KR");
    expect(useBackendSettingsStore.getState().selectedCountryCode).toBe("KR");
  });
});
