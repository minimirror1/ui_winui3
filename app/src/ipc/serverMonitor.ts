import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { BackendTrafficBatchDto } from "./BackendTrafficBatchDto";
import type { BackendTrafficCountsDto } from "./BackendTrafficCountsDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */

/** `IBackendTrafficTap.GetSnapshot` + `GetCounts` + `GetEntries`, in one trip. */
export function trafficBackendSnapshot(): Promise<BackendTrafficBatchDto> {
  return invoke<BackendTrafficBatchDto>("traffic_backend_snapshot");
}

/** `ClearCountsCommand` — resets the four counters only; the traffic log is untouched. */
export function trafficBackendClearCounts(): Promise<BackendTrafficCountsDto> {
  return invokeWithToast<BackendTrafficCountsDto>("traffic_backend_clear_counts");
}

/** Records one synthetic request/response pair, for exercising the page with no reachable backend. */
export function trafficBackendDemoRecord(): Promise<void> {
  return invokeWithToast<void>("traffic_backend_demo_record");
}
