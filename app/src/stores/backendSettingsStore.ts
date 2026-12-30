import { create } from "zustand";
import {
  apiKeyGetPresence,
  apiKeySet,
  backendCompare,
  backendGetSettings,
  backendGetStoreDetail,
  backendGetStoreList,
  backendSaveSettings,
} from "@/ipc/backend";
import { describeBackendError } from "@/ipc/backendErrors";
import { parseCountryCode } from "@/lib/countries";
import { detailMessage, type DetailMessage } from "@/lib/detailMessage";
import { classifyServerError, serverErrorMessageKey, serverErrorRawDetail } from "@/lib/serverErrorText";
import { comparisonSummary } from "@/routes/backend-settings/comparisonText";
import type { BackendComparisonDto } from "@/ipc/BackendComparisonDto";
import type { BackendMappingEntryDto } from "@/ipc/BackendMappingEntryDto";
import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";
import type { BackendPcSummaryDto } from "@/ipc/BackendPcSummaryDto";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";

/**
 * Explicit state machine for the Country -> Store -> PC cascade, replacing the WinUI
 * `_suppressStoreCascade` re-entrancy flag (`docs/migration-status.md` row "백엔드 설정 — 서버
 * 선택 캐스케이드"). Each stage is a distinct value instead of an `isLoading` boolean, so the UI
 * can tell "never fetched" apart from "fetched empty" apart from "fetching now" without guessing
 * from a combination of flags.
 */
export type CascadeStatus =
  | "idle"
  | "loadingStores"
  | "storesLoaded"
  | "loadingDetail"
  | "detailLoaded"
  | "error";

interface BackendSettingsState {
  // ── local draft (`BackendSettingsDto` minus the API key) ──
  isSyncEnabled: boolean;
  baseUrl: string;
  bearerToken: string;
  storeId: string;
  storeName: string;
  storeCountryCode: string;
  pcId: string;
  pcName: string;
  softwareVersion: string;
  deviceObjectMappings: BackendMappingEntryDto[];
  serverObjects: BackendObjectSummaryDto[];
  syncIntervalSeconds: number;

  // ── server-selection cascade ──
  selectedCountryCode: string;
  cascadeStatus: CascadeStatus;
  /** The cascade's empty/error line, untranslated; `null` when there is nothing to say. */
  cascadeMessage: DetailMessage | null;
  storeList: BackendStoreSummaryDto[];
  selectedStoreId: string;
  pcList: BackendPcSummaryDto[];
  selectedPcId: string;
  storeDetail: BackendStoreDetailDto | null;

  // ── API key presence (never the key itself) ──
  apiKeyPresent: boolean;
  /**
   * Phase 10's gate for starting backend background services (`App.xaml.cs:62-65`'s
   * `StartBackendServices()` call) — set once at boot by `useBackendApiKeyBoot` (`true` when a
   * key was already present, or after the startup prompt's 저장 saves one) and left `false` when
   * the user dismisses the prompt without saving (Esc, a backdrop click, or "API 키 없이 시작").
   * Phase 10 reads this instead of re-deriving the WinUI boot sequence; it does not
   * retroactively flip when `apiKeyPresent` changes afterwards
   * (e.g. via `ConnectionSection`), matching WinUI's one-shot `OnLaunched` check.
   */
  backendTasksAllowed: boolean;

  // ── compare / save ──
  comparison: BackendComparisonDto | null;
  /**
   * The local panel's status line, untranslated; `null` when there is nothing to say. Its
   * `detail` is the raw backend text behind a translated error, for a tooltip.
   */
  localStatusMessage: DetailMessage | null;
  saving: boolean;

  hydrate: () => Promise<void>;
  selectCountryCode: (countryCode: string) => Promise<void>;
  selectStore: (storeId: string) => Promise<void>;
  selectPc: (pcId: string) => void;
  applyServerValues: () => void;
  setLocalField: <K extends LocalFieldKey>(key: K, value: BackendSettingsState[K]) => void;
  compare: () => Promise<void>;
  /** Resolves `true` once the settings were written (the PC-metadata PUT may still have failed). */
  save: () => Promise<boolean>;
  setApiKey: (apiKey: string) => Promise<void>;
  setBackendTasksAllowed: (allowed: boolean) => void;
}

type LocalFieldKey =
  | "isSyncEnabled"
  | "baseUrl"
  | "bearerToken"
  | "storeId"
  | "storeName"
  | "storeCountryCode"
  | "pcId"
  | "pcName"
  | "softwareVersion"
  | "syncIntervalSeconds";

/** A rejected IPC call as friendly text, the raw backend string kept as `detail`. */
function errorMessage(err: unknown): DetailMessage {
  const { key, params, detail } = describeBackendError(err instanceof Error ? err.message : String(err));
  return detailMessage(key, params, detail);
}

// Re-entrancy guards: a stale cascade response (country/store changed again before the previous
// fetch returned) is dropped by comparing against the generation that was current when the
// request started, instead of relying on a boolean "is one in flight" flag.
let countryRequestGeneration = 0;
let storeRequestGeneration = 0;

/** The data fields only, so tests can reset the store between cases with `setState`. */
export const backendSettingsInitialState = {
  isSyncEnabled: true,
  baseUrl: "",
  bearerToken: "",
  storeId: "",
  storeName: "",
  storeCountryCode: "",
  pcId: "",
  pcName: "",
  softwareVersion: "",
  deviceObjectMappings: [] as BackendMappingEntryDto[],
  serverObjects: [] as BackendObjectSummaryDto[],
  syncIntervalSeconds: 5,

  selectedCountryCode: "",
  cascadeStatus: "idle" as CascadeStatus,
  cascadeMessage: null as DetailMessage | null,
  storeList: [] as BackendStoreSummaryDto[],
  selectedStoreId: "",
  pcList: [] as BackendPcSummaryDto[],
  selectedPcId: "",
  storeDetail: null as BackendStoreDetailDto | null,

  apiKeyPresent: false,
  backendTasksAllowed: false,

  comparison: null as BackendComparisonDto | null,
  localStatusMessage: null as DetailMessage | null,
  saving: false,
};

export const useBackendSettingsStore = create<BackendSettingsState>((set, get) => ({
  ...backendSettingsInitialState,

  hydrate: async () => {
    try {
      const settings = await backendGetSettings();
      set({
        isSyncEnabled: settings.isSyncEnabled,
        baseUrl: settings.baseUrl,
        bearerToken: settings.bearerToken,
        storeId: settings.storeId,
        storeName: settings.storeName,
        storeCountryCode: settings.storeCountryCode,
        pcId: settings.pcId,
        pcName: settings.pcName,
        softwareVersion: settings.softwareVersion,
        deviceObjectMappings: settings.deviceObjectMappings,
        serverObjects: settings.serverObjects,
        syncIntervalSeconds: settings.syncIntervalSeconds,
      });
    } catch {
      // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
    }

    try {
      set({ apiKeyPresent: await apiKeyGetPresence() });
    } catch {
      // Same fallback as above.
    }
  },

  selectCountryCode: async (countryCode) => {
    // Blank clears the cascade. Anything else has to be on the ISO 3166-1 list (either case):
    // an unknown code is neither selected nor sent to the server, and leaves the state as it was.
    const code = countryCode === "" ? "" : parseCountryCode(countryCode);
    if (code === null) {
      return;
    }

    const generation = ++countryRequestGeneration;
    set({
      selectedCountryCode: code,
      cascadeStatus: code ? "loadingStores" : "idle",
      cascadeMessage: null,
      storeList: [],
      selectedStoreId: "",
      pcList: [],
      selectedPcId: "",
      storeDetail: null,
    });

    if (!code) {
      return;
    }

    try {
      const stores = await backendGetStoreList(code);
      if (generation !== countryRequestGeneration) {
        return; // A newer country selection superseded this fetch.
      }
      set({
        storeList: stores,
        cascadeStatus: "storesLoaded",
        // `BackendSettingsViewModel.FetchStoreListAsync` hard-codes this in Korean; localized here.
        cascadeMessage: stores.length === 0 ? detailMessage("BackendSettings_Status_NoStoresInCountry") : null,
      });
    } catch (err) {
      if (generation !== countryRequestGeneration) {
        return;
      }
      set({ cascadeStatus: "error", cascadeMessage: errorMessage(err) });
    }
  },

  selectStore: async (storeId) => {
    const generation = ++storeRequestGeneration;
    set({
      selectedStoreId: storeId,
      cascadeStatus: storeId ? "loadingDetail" : get().cascadeStatus,
      cascadeMessage: null,
      pcList: [],
      selectedPcId: "",
      storeDetail: null,
    });

    if (!storeId) {
      return;
    }

    try {
      const detail = await backendGetStoreDetail(storeId);
      if (generation !== storeRequestGeneration) {
        return; // A newer store selection superseded this fetch.
      }
      set({ storeDetail: detail, pcList: detail.pcs, cascadeStatus: "detailLoaded" });
    } catch (err) {
      if (generation !== storeRequestGeneration) {
        return;
      }
      set({ cascadeStatus: "error", cascadeMessage: errorMessage(err) });
    }
  },

  selectPc: (pcId) => {
    const pc = get().pcList.find((candidate) => candidate.pcId === pcId);
    set({
      selectedPcId: pcId,
      // Live objects replace the cache the moment a PC with a known object list is selected —
      // `BackendSettingsViewModel.OnSelectedServerPcChanged` + `RefreshMappedServerObjects`.
      serverObjects: pc ? pc.objects : get().serverObjects,
    });
  },

  // `BackendSettingsViewModel` hard-codes these status lines in Korean; they are localized here.
  // (The comparison summary still comes from `acc_backend::compare` as Korean text.)
  applyServerValues: () => {
    const state = get();
    const pc = state.pcList.find((candidate) => candidate.pcId === state.selectedPcId);
    if (!state.storeDetail || !pc) {
      set({ localStatusMessage: detailMessage("BackendSettings_Status_LoadServerFirst") });
      return;
    }

    set({
      storeId: state.storeDetail.storeId,
      storeName: state.storeDetail.storeName ?? "",
      storeCountryCode: state.storeDetail.countryCode ?? "",
      pcId: pc.pcId,
      pcName: pc.pcName ?? state.pcName,
      softwareVersion: pc.swVersion ?? state.softwareVersion,
      localStatusMessage: detailMessage("BackendSettings_Status_ServerValuesApplied"),
    });
  },

  setLocalField: (key, value) => set({ [key]: value } as Partial<BackendSettingsState>),

  compare: async () => {
    const state = get();
    try {
      const result = await backendCompare(
        {
          storeId: state.storeId,
          storeName: state.storeName,
          storeCountryCode: state.storeCountryCode || null,
          pcId: state.pcId,
          pcName: state.pcName,
          swVersion: state.softwareVersion,
          deviceObjectMappings: state.deviceObjectMappings,
        },
        state.storeDetail,
        state.selectedPcId || null,
      );
      set({
        comparison: result,
        localStatusMessage: comparisonSummary(result),
      });
    } catch (err) {
      set({ localStatusMessage: errorMessage(err) });
    }
  },

  save: async () => {
    const state = get();
    set({ saving: true });
    try {
      const result = await backendSaveSettings({
        isSyncEnabled: state.isSyncEnabled,
        baseUrl: state.baseUrl,
        bearerToken: state.bearerToken,
        storeId: state.storeId,
        storeName: state.storeName,
        storeCountryCode: state.storeCountryCode,
        pcId: state.pcId,
        pcName: state.pcName,
        softwareVersion: state.softwareVersion,
        deviceObjectMappings: state.deviceObjectMappings,
        serverObjects: state.serverObjects,
        syncIntervalSeconds: state.syncIntervalSeconds,
      });
      // The save trims the store name; show what was written unless the field was edited meanwhile.
      if (get().storeName === state.storeName) {
        set({ storeName: result.settings.storeName });
      }
      if (result.pcSyncOk === false) {
        // `pcSyncMessage` is the raw PUT response (a JSON error body or an HTML error page) —
        // show a friendly summary and keep the raw text around for a tooltip.
        const category = classifyServerError(null, result.pcSyncMessage);
        set({
          localStatusMessage: detailMessage(
            "BackendSettings_Status_SavedPcSyncFailed",
            { reasonKey: serverErrorMessageKey(category) },
            serverErrorRawDetail(result.pcSyncMessage) ?? undefined,
          ),
        });
      } else {
        set({ localStatusMessage: detailMessage("BackendSettings_Status_Saved") });
      }
      return true;
    } catch (err) {
      set({ localStatusMessage: errorMessage(err) });
      return false;
    } finally {
      set({ saving: false });
    }
  },

  setApiKey: async (apiKey) => {
    try {
      set({ apiKeyPresent: await apiKeySet(apiKey) });
    } catch (err) {
      set({ localStatusMessage: errorMessage(err) });
    }
  },

  setBackendTasksAllowed: (allowed) => set({ backendTasksAllowed: allowed }),
}));
