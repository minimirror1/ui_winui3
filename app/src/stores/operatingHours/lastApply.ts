import type { OperatingHoursDayDto } from "@/ipc/OperatingHoursDayDto";
import { scheduleFingerprint, writeApplyRecord } from "@/lib/operatingHoursStatus";
import type { OpsBatchSendResult } from "./types";

/**
 * Leaves the dashboard's "last applied to devices" record (`lib/operatingHoursStatus.ts`) once a
 * device write has answered. Called only after the epoch check, so a write the page has already
 * left behind records nothing. A batch whose IPC call was rejected has no tally and records nothing.
 */
export function recordApply(storeId: string, days: OperatingHoursDayDto[], at: number, results: OpsBatchSendResult[]) {
  const failedIds = results.filter((result) => !result.success).map((result) => result.deviceId);
  writeApplyRecord({
    storeId,
    at,
    ok: results.length > 0 && failedIds.length === 0,
    total: results.length,
    failedIds,
    scheduleFingerprint: scheduleFingerprint(days),
  });
}
