import { invoke } from "@tauri-apps/api/core";
import type { BackendComparisonDto } from "./BackendComparisonDto";
import type { BackendLocalSnapshotDto } from "./BackendLocalSnapshotDto";
import type { BackendSaveResultDto } from "./BackendSaveResultDto";
import type { BackendSettingsDto } from "./BackendSettingsDto";
import type { BackendStoreDetailDto } from "./BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "./BackendStoreSummaryDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function backendGetSettings(): Promise<BackendSettingsDto> {
  return invoke<BackendSettingsDto>("backend_get_settings");
}

export function backendSaveSettings(settings: BackendSettingsDto): Promise<BackendSaveResultDto> {
  return invoke<BackendSaveResultDto>("backend_save_settings", { settings });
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
  return invoke<boolean>("api_key_set", { apiKey });
}
