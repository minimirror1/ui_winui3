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

/** Resolves/rejects on demand, so a test can control exactly when a fetch "returns". */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

    first.resolve({ storeId: "store-a", storeName: "A", countryCode: "KR", pcs: [] });
    await aPromise;
    expect(useBackendSettingsStore.getState().selectedStoreId).toBe("store-b");
    expect(useBackendSettingsStore.getState().storeDetail).toBeNull();

    second.resolve({ storeId: "store-b", storeName: "B", countryCode: "KR", pcs: [] });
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

  it("reports a failed PC-metadata sync without discarding the local save", async () => {
    saveSettings.mockResolvedValue({
      settings: settingsDto({ storeId: "s1", pcId: "p1" }),
      pcSyncOk: false,
      pcSyncMessage: "offline",
    });
    useBackendSettingsStore.setState({ storeId: "s1", pcId: "p1" });

    await useBackendSettingsStore.getState().save();

    expect(useBackendSettingsStore.getState().localStatusMessage).toBe(
      "저장했지만 PC metadata 보고에 실패했습니다. offline",
    );
    expect(useBackendSettingsStore.getState().saving).toBe(false);
  });
});
