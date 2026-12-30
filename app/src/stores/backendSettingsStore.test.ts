import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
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
import type { DetailMessage } from "@/lib/detailMessage";
import { deferred } from "@/test/fixtures";
import { backendSettingsInitialState, useBackendSettingsStore } from "./backendSettingsStore";

/** A store message as the UI renders it, in the current language. */
function rendered(message: DetailMessage | null): string | null {
  return message ? i18n.t(message.key, message.params) : null;
}

afterEach(async () => {
  await i18n.changeLanguage("ko");
});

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
    const message = useBackendSettingsStore.getState().cascadeMessage;
    expect(message).toEqual({ key: "BackendSettings_Status_NoStoresInCountry" });
    expect(rendered(message)).toBe("이 나라에 등록된 매장이 없습니다.");
    await i18n.changeLanguage("en");
    expect(rendered(message)).toBe("No stores are registered for this country.");
  });

  it("surfaces a transport failure as an explicit error state, in friendly words with the raw text kept", async () => {
    const raw = "error sending request for url (https://server.invalid/api/stores?country=KR)";
    getStoreList.mockRejectedValue(new Error(raw));

    await useBackendSettingsStore.getState().selectCountryCode("KR");

    const state = useBackendSettingsStore.getState();
    expect(state.cascadeStatus).toBe("error");
    expect(state.cascadeMessage).toEqual({ key: "BackendError_ServerUnreachable", detail: raw });
    expect(rendered(state.cascadeMessage)).toBe("서버에 연결할 수 없습니다. 인터넷 연결과 서버 주소를 확인해 주십시오.");
    await i18n.changeLanguage("en");
    expect(rendered(state.cascadeMessage)).toBe(
      "Can't reach the server. Check the internet connection and the server address.",
    );
  });

  it("puts a store-detail failure through the same friendly mapping", async () => {
    getStoreDetail.mockRejectedValue(new Error("backend request timed out"));

    await useBackendSettingsStore.getState().selectStore("store-a");

    const state = useBackendSettingsStore.getState();
    expect(state.cascadeStatus).toBe("error");
    expect(state.cascadeMessage?.key).toBe("BackendError_ServerTimeout");
    expect(state.cascadeMessage?.detail).toBe("backend request timed out");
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
    expect(rendered(state.localStatusMessage)).toBe(
      "저장했지만 PC 정보를 서버에 보고하지 못했습니다. 인증에 실패했습니다. API 키 또는 Bearer 토큰을 확인하십시오.",
    );
    expect(state.localStatusMessage?.detail).toBe('{"errorCode":"UNAUTHORIZED","message":"missing bearer token"}');
    expect(state.saving).toBe(false);
    await i18n.changeLanguage("en");
    expect(rendered(state.localStatusMessage)).toBe(
      "Saved, but couldn't report the PC information to the server. Authentication failed. Check the API key or Bearer token.",
    );
  });

  it("localizes the plain status lines (saved / apply / load-first) in ko and en", async () => {
    saveSettings.mockResolvedValueOnce({ settings: settingsDto({}), pcSyncOk: true, pcSyncMessage: null });
    await useBackendSettingsStore.getState().save();
    const saved = useBackendSettingsStore.getState().localStatusMessage;
    expect(rendered(saved)).toBe("저장했습니다.");

    useBackendSettingsStore.getState().applyServerValues();
    const loadFirst = useBackendSettingsStore.getState().localStatusMessage;
    expect(rendered(loadFirst)).toBe("서버에서 매장과 PC를 먼저 불러와야 적용할 수 있습니다.");

    useBackendSettingsStore.setState({
      storeDetail: {
        storeId: "s1",
        storeName: "Seoul",
        countryCode: "KR",
        pcs: [],
        address: null,
        latitude: null,
        longitude: null,
        timezone: null,
      },
      pcList: [{ pcId: "p1", pcName: "PC-1", swVersion: null, objects: [] }],
      selectedPcId: "p1",
    });
    useBackendSettingsStore.getState().applyServerValues();
    const applied = useBackendSettingsStore.getState().localStatusMessage;
    expect(rendered(applied)).toBe("서버 값을 로컬 설정에 적용했습니다.");

    await i18n.changeLanguage("en");
    expect([rendered(saved), rendered(loadFirst), rendered(applied)]).toEqual([
      "Saved.",
      "Load a store and PC from the server first, then apply.",
      "Applied the server values to the local settings.",
    ]);
    expect(JSON.stringify([saved, loadFirst, applied])).not.toMatch(/[가-힣]/);
  });

  it("setBackendTasksAllowed just flips the Phase 10 gate flag", () => {
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(false);
    useBackendSettingsStore.getState().setBackendTasksAllowed(true);
    expect(useBackendSettingsStore.getState().backendTasksAllowed).toBe(true);
  });

  it("shows the store name as the save wrote it, unless the field was edited meanwhile", async () => {
    useBackendSettingsStore.setState({ storeName: " Dosan  " });
    saveSettings.mockResolvedValueOnce({ settings: settingsDto({ storeName: "Dosan" }), pcSyncOk: null, pcSyncMessage: null });
    await useBackendSettingsStore.getState().save();
    expect(useBackendSettingsStore.getState().storeName).toBe("Dosan");

    const pending = deferred<Awaited<ReturnType<typeof backendSaveSettings>>>();
    useBackendSettingsStore.setState({ storeName: "Dosan " });
    saveSettings.mockReturnValueOnce(pending.promise);
    const saving = useBackendSettingsStore.getState().save();
    useBackendSettingsStore.getState().setLocalField("storeName", "Dosan 2");
    pending.resolve({ settings: settingsDto({ storeName: "Dosan" }), pcSyncOk: null, pcSyncMessage: null });
    await saving;
    expect(useBackendSettingsStore.getState().storeName).toBe("Dosan 2");
  });

  it("save resolves true on success and false when the save itself fails", async () => {
    saveSettings.mockResolvedValueOnce({ settings: settingsDto({}), pcSyncOk: null, pcSyncMessage: null });
    await expect(useBackendSettingsStore.getState().save()).resolves.toBe(true);

    saveSettings.mockRejectedValueOnce(new Error("failed to write settings file: disk full"));
    await expect(useBackendSettingsStore.getState().save()).resolves.toBe(false);
    expect(useBackendSettingsStore.getState().localStatusMessage).toEqual({
      key: "BackendError_SaveFailed",
      detail: "failed to write settings file: disk full",
    });
  });

  it("a failed API-key save shows friendly text, not the raw credential-store error", async () => {
    apiKeySetMock.mockRejectedValueOnce(new Error("credential store error: no secret service"));

    await useBackendSettingsStore.getState().setApiKey("k");

    const message = useBackendSettingsStore.getState().localStatusMessage;
    expect(message?.key).toBe("BackendError_ApiKeyStore");
    expect(message?.detail).toBe("credential store error: no secret service");
    expect(rendered(message)).not.toContain("credential store");
  });
});

describe("backendSettingsStore — country allowlist", () => {
  beforeEach(() => {
    getStoreList.mockReset();
    getStoreDetail.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it.each(["ZZ", "XX", "K1", "KOR", "UK", " "])(
    "selectCountryCode(%j) is not a country: no fetch, state untouched",
    async (code) => {
      await useBackendSettingsStore.getState().selectCountryCode(code);

      expect(getStoreList).not.toHaveBeenCalled();
      const state = useBackendSettingsStore.getState();
      expect(state.selectedCountryCode).toBe("");
      expect(state.cascadeStatus).toBe("idle");
      expect(state.cascadeMessage).toBeNull();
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
});
