import { useTranslation } from "react-i18next";
import { CircleCheck, Download, TriangleAlert } from "lucide-react";
import { LOAD_DISCARD_COPY, useLeaveGuard } from "@/components/useLeaveGuard";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { completedAtText, intToPaddedId } from "@/lib/format";
import { OPS_LINKS, OPS_SEND_BLOCKED_LINKS } from "@/manual/troubleshootingLinks";
import {
  selectBatchProgressValue,
  selectHasUnsavedEdits,
  selectSendBlockedReason,
  useOperatingHoursStore,
} from "@/stores/operatingHoursStore";
import { CompareResultsList } from "./CompareResultsList";
import { SEND_BLOCKED_NOTE_KEY, SEND_BLOCKED_REASON_ID, useDevicePaneBusy } from "./model";
import { DeviceChip } from "./parts";

/**
 * Under the device pane's write bar: why the sends are off (with the load again), the batch progress, what the
 * last send or batch did (failed devices as chips), and the last compare-all. Only reads and selects devices —
 * the sends themselves start from `DevicePane`'s buttons.
 */
export function DeviceSendStatus() {
  const { t, i18n } = useTranslation();
  const deviceSendResult = useOperatingHoursStore((state) => state.deviceSendResult);
  const batchSendResults = useOperatingHoursStore((state) => state.batchSendResults);
  const hasUnsavedEdits = useOperatingHoursStore(selectHasUnsavedEdits);
  const isBatchInProgress = useOperatingHoursStore((state) => state.isBatchInProgress);
  const batchLabel = useOperatingHoursStore((state) => state.batchLabel);
  const batchResultMessage = useOperatingHoursStore((state) => state.batchResultMessage);
  const batchSendFinishedAt = useOperatingHoursStore((state) => state.batchSendFinishedAt);
  const batchError = useOperatingHoursStore((state) => state.batchError);
  const batchDone = useOperatingHoursStore((state) => state.batchDone);
  const batchTotal = useOperatingHoursStore((state) => state.batchTotal);
  const loadStatus = useOperatingHoursStore((state) => state.loadStatus);
  const sendBlockedReason = useOperatingHoursStore(selectSendBlockedReason);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const setCurrentDeviceId = useOperatingHoursStore((state) => state.setCurrentDeviceId);
  // The retry under the bar replaces the rows like the header's load does, so it asks the same question over edits.
  const { guardLeave: guardLoad, leaveDialog: loadDialog } = useLeaveGuard(LOAD_DISCARD_COPY);
  const busy = useDevicePaneBusy();

  const canSend = sendBlockedReason === null;
  const failedSendIds = batchSendResults.filter((result) => !result.success).map((result) => result.deviceId);
  const batchPartial = failedSendIds.length > 0;
  // The failed-IDs sentence with the chips where `{{ids}}` goes, so word order stays the translation's.
  const [failedIdsBefore, failedIdsAfter = ""] = t("OperatingHours_Device_BatchFailedIds", { ids: "\u0000" }).split(
    "\u0000",
  );

  return (
    <>
      {/* Under the bar: why the sends are off, the batch progress, and what the last send or batch did. */}
      <div className="space-y-2">
        {sendBlockedReason !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-xs">
            <p id={SEND_BLOCKED_REASON_ID}>
              {t(SEND_BLOCKED_NOTE_KEY[sendBlockedReason])}{" "}
              <TroubleshootLink link={OPS_SEND_BLOCKED_LINKS[sendBlockedReason]} />
            </p>
            {/* A reload only helps a load that has not succeeded; invalid rows are fixed in the edit column. */}
            {sendBlockedReason !== "equalTimes" && sendBlockedReason !== "invalidTimes" && (
              <Button
                variant="outline"
                size="sm"
                disabled={loadStatus === "loading"}
                onClick={() => guardLoad(() => void loadFromServer())}
                className="bg-background"
              >
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Download size={13} aria-hidden="true" />
                  {t("OperatingHours_Server_LoadButton")}
                </span>
              </Button>
            )}
          </div>
        )}

        {canSend && hasUnsavedEdits && (
          <p className="text-xs text-muted-foreground">
            {t("OperatingHours_Device_SendIncludesUnsaved")}
          </p>
        )}

        {isBatchInProgress && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {t(batchLabel === "compare" ? "OperatingHours_Device_BatchCompare" : "OperatingHours_Device_BatchSend")}
            </p>
            {/* A compare-all reports no progress on the way, so its bar only says that something is running. */}
            <Progress
              value={selectBatchProgressValue({ batchDone, batchTotal })}
              indeterminate={batchLabel === "compare"}
            />
          </div>
        )}

        {/* The device's answer in the UI language; its own words are the hover text. */}
        {deviceSendResult && (
          <p
            title={deviceSendResult.message}
            className={cn(
              "flex items-center gap-1.5 text-xs",
              deviceSendResult.success ? "text-[var(--conn-success-fg)]" : "text-[var(--conn-critical)]",
            )}
          >
            {deviceSendResult.success && <CircleCheck size={14} aria-hidden="true" className="shrink-0" />}
            {t(deviceSendResult.success ? "OperatingHours_Device_SendOk" : "OperatingHours_Device_SendFailed", {
              deviceId: intToPaddedId(deviceSendResult.deviceId),
              time: completedAtText(deviceSendResult.at, i18n.language),
            })}
            {!deviceSendResult.success && <TroubleshootLink link={OPS_LINKS.sendFailed} />}
          </p>
        )}
        {batchError ? (
          <p className="text-sm text-[var(--conn-critical)]">
            {t(
              batchLabel === "compare"
                ? "OperatingHours_Device_BatchCompareFailed"
                : "OperatingHours_Device_BatchSendFailed",
              { error: batchError },
            )}{" "}
            <TroubleshootLink link={OPS_LINKS.batchFailed} />
          </p>
        ) : (
          batchResultMessage && (
            // All applied → success; some failed → warning, with the failed devices listed below.
            <p
              data-tone={batchPartial ? "warning" : "success"}
              className={cn(
                "flex items-center gap-1.5 text-xs",
                batchPartial ? "text-[var(--conn-caution-fg)]" : "text-[var(--conn-success-fg)]",
              )}
            >
              {batchPartial ? (
                <TriangleAlert size={14} aria-hidden="true" className="shrink-0" />
              ) : (
                <CircleCheck size={14} aria-hidden="true" className="shrink-0" />
              )}
              {t("OperatingHours_Device_BatchResult", {
                ok: batchSendResults.length - failedSendIds.length,
                total: batchSendResults.length,
                time: batchSendFinishedAt === null ? "" : completedAtText(batchSendFinishedAt, i18n.language),
              })}
              {batchPartial && <TroubleshootLink link={OPS_LINKS.batchFailed} />}
            </p>
          )
        )}
        {failedSendIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--conn-critical)]">
            {failedIdsBefore.trim() && <span>{failedIdsBefore.trim()}</span>}
            {failedSendIds.map((id) => (
              <DeviceChip
                key={id}
                deviceId={id}
                mark="✕"
                color="var(--conn-critical)"
                statusLabel={t("OperatingHours_Device_SendFailed", { deviceId: intToPaddedId(id) })}
                hideStatus
                disabled={busy}
                onSelect={setCurrentDeviceId}
              />
            ))}
            {failedIdsAfter.trim() && <span>{failedIdsAfter.trim()}</span>}
          </div>
        )}

        <CompareResultsList />
      </div>
      {loadDialog}
    </>
  );
}
