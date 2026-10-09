import type { ScanTrigger } from "@/stores/deviceStore";

export interface MissingDevicesReport {
  /** ISO 8601 UTC, when the compare ran. */
  reportedAt: string;
  scanTrigger: ScanTrigger;
  scanRange: { startId: number; endId: number };
  savedIds: number[];
  foundIds: number[];
  missingIds: number[];
  outOfRangeIds: number[];
}

/**
 * Report "the scan did not find these saved devices" to the backend.
 *
 * TODO(server-report): wire to the backend once the endpoint exists — expected to become a
 * `commands/backend.rs` command (the Rust side owns the API key and `BackendServerCatalogClient`),
 * invoked via `ipc/backend.ts`. Until then this records nothing and never touches the network.
 * Keep the signature; the caller (`useMissingDevicesRetry`) already builds the full payload.
 */
export async function reportMissingDevices(report: MissingDevicesReport): Promise<void> {
  void report;
}
