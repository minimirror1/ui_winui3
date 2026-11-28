import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { BackendComparisonDto } from "./BackendComparisonDto";
import type { BackendConnectionTestOverridesDto } from "./BackendConnectionTestOverridesDto";
import type { BackendConnectionTestReportDto } from "./BackendConnectionTestReportDto";
import type { BackendLocalSnapshotDto } from "./BackendLocalSnapshotDto";
import type { BackendMutationResultDto } from "./BackendMutationResultDto";
import type { BackendObjectCreateRequestDto } from "./BackendObjectCreateRequestDto";
import type { BackendObjectCreateResponseDto } from "./BackendObjectCreateResponseDto";
import type { BackendPcAddResponseDto } from "./BackendPcAddResponseDto";
import type { BackendPcCreateRequestDto } from "./BackendPcCreateRequestDto";
import type { BackendPcUpdateRequestDto } from "./BackendPcUpdateRequestDto";
import type { BackendSaveResultDto } from "./BackendSaveResultDto";
import type { BackendSettingsDto } from "./BackendSettingsDto";
import type { BackendStoreCreateRequestDto } from "./BackendStoreCreateRequestDto";
import type { BackendStoreCreateResponseDto } from "./BackendStoreCreateResponseDto";
import type { BackendStoreDetailDto } from "./BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "./BackendStoreSummaryDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function backendGetSettings(): Promise<BackendSettingsDto> {
  return invoke<BackendSettingsDto>("backend_get_settings");
}

export function backendSaveSettings(settings: BackendSettingsDto): Promise<BackendSaveResultDto> {
  return invokeWithToast<BackendSaveResultDto>("backend_save_settings", { settings });
}

export function backendGetStoreList(countryCode: string): Promise<BackendStoreSummaryDto[]> {
  return invoke<BackendStoreSummaryDto[]>("backend_get_store_list", { countryCode });
}

export function backendGetStoreDetail(storeId: string): Promise<BackendStoreDetailDto> {
  return invoke<BackendStoreDetailDto>("backend_get_store_detail", { storeId });
}

/**
 * `serverDetail`/`pcId` are the `ServerPanel` cascade's current selection — `null` for either
 * (nothing fetched / selected yet) makes the comparison report "서버 값을 먼저 조회해야
 * 비교할 수 있습니다." instead of comparing against stale or absent data.
 */
export function backendCompare(
  local: BackendLocalSnapshotDto,
  serverDetail: BackendStoreDetailDto | null,
  pcId: string | null,
): Promise<BackendComparisonDto> {
  return invoke<BackendComparisonDto>("backend_compare", { local, serverDetail, pcId });
}

/** Never returns the key itself — only whether one is stored. See `commands/backend.rs`. */
export function apiKeyGetPresence(): Promise<boolean> {
  return invoke<boolean>("api_key_get_presence");
}

/** A blank `apiKey` deletes the stored credential. */
export function apiKeySet(apiKey: string): Promise<boolean> {
  return invokeWithToast<boolean>("api_key_set", { apiKey });
}

/**
 * Quiet variants for the setup wizard (`routes/backend-settings/ServerWizard`), which shows its own
 * inline error block — the toasting versions above would report the same failure twice.
 */
export function apiKeySetQuiet(apiKey: string): Promise<boolean> {
  return invoke<boolean>("api_key_set", { apiKey });
}

export function backendSaveSettingsQuiet(settings: BackendSettingsDto): Promise<BackendSaveResultDto> {
  return invoke<BackendSaveResultDto>("backend_save_settings", { settings });
}

// ── setup wizard mutations — bare `invoke`: the wizard renders every failure inline ──────

export function backendCreateStore(
  request: BackendStoreCreateRequestDto,
): Promise<BackendStoreCreateResponseDto> {
  return invoke<BackendStoreCreateResponseDto>("backend_create_store", { request });
}

export function backendCreatePc(
  storeId: string,
  request: BackendPcCreateRequestDto,
): Promise<BackendPcAddResponseDto> {
  return invoke<BackendPcAddResponseDto>("backend_create_pc", { storeId, request });
}

export function backendUpdatePc(
  storeId: string,
  pcId: string,
  request: BackendPcUpdateRequestDto,
): Promise<BackendMutationResultDto> {
  return invoke<BackendMutationResultDto>("backend_update_pc", { storeId, pcId, request });
}

export function backendCreateObject(
  storeId: string,
  pcId: string,
  request: BackendObjectCreateRequestDto,
): Promise<BackendObjectCreateResponseDto> {
  return invoke<BackendObjectCreateResponseDto>("backend_create_object", {
    storeId,
    pcId,
    request,
  });
}

/**
 * `StartBackendServices()` / `MainWindow_Closed`'s stops — Phase 10's two backend background
 * services (SSE, dashboard sync). Returns how many tasks started: `2` when a key is stored, `0`
 * when Rust's "no API key, no backend task" gate (`docs/architecture.md` §10 item 10) refused, or
 * when they were already running. `false` stops them.
 *
 * Stays on the bare `invoke` (Phase 18, `docs/migration-status.md` §5): its only call site
 * (`useBackendServices`) fires on every boot where a key is already stored, not just from an
 * explicit UI toggle, so routing it through the toast wrapper would toast on every launch without
 * a reachable backend.
 */
export function backendTasksSetAllowed(allowed: boolean): Promise<number> {
  return invoke<number>("backend_tasks_set_allowed", { allowed });
}

// ── server connection test (docs/server-connection-test-plan.md) ──────────

/** Runs the ten-step diagnostic against `overrides` (the form's draft) or the saved settings. */
export function backendConnectionTest(
  overrides: BackendConnectionTestOverridesDto | null,
): Promise<BackendConnectionTestReportDto> {
  return invokeWithToast<BackendConnectionTestReportDto>("backend_connection_test", { overrides });
}

/**
 * [`backendConnectionTest`] without the toast, for the setup wizard. `overrides.apiKey` checks a
 * pasted key before it is saved (never stored or echoed back by Rust).
 */
export function backendConnectionTestQuiet(
  overrides: BackendConnectionTestOverridesDto | null,
): Promise<BackendConnectionTestReportDto> {
  return invoke<BackendConnectionTestReportDto>("backend_connection_test", { overrides });
}

/** Cancel must never toast — pressing it while nothing is running is not an error. */
export function backendConnectionTestCancel(): Promise<boolean> {
  return invoke<boolean>("backend_connection_test_cancel");
}
