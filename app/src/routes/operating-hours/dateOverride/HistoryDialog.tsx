import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DateOverrideAuditEntry } from "@/ipc/dateOverride";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { deviceIdText } from "../devicePane/model";
import { shortDate } from "./text";

/** `event` in the audit log → its words. An event this build does not know shows as it is written. */
const EVENT_KEY: Record<string, string> = {
  "override.created": "DateOverride_Event_Created",
  "override.updated": "DateOverride_Event_Updated",
  "override.deleted": "DateOverride_Event_Deleted",
  "override.enabled": "DateOverride_Event_Enabled",
  "baseline.updated": "DateOverride_Event_BaselineUpdated",
  "job.created": "DateOverride_Event_JobCreated",
  "job.set_sent": "DateOverride_Event_SetSent",
  "job.set_response": "DateOverride_Event_SetResponse",
  "job.readback": "DateOverride_Event_Readback",
  "job.verified": "DateOverride_Event_Verified",
  "job.converged_by_readback": "DateOverride_Event_Converged",
  "job.retry_scheduled": "DateOverride_Event_RetryScheduled",
  "job.failed": "DateOverride_Event_Failed",
  "reconcile.run": "DateOverride_Event_Reconcile",
  "restore.overdue": "DateOverride_Event_RestoreOverdue",
  "conflict.resolved": "DateOverride_Event_ConflictResolved",
  "mt_sc.external_write": "DateOverride_Event_ExternalWrite",
};

/** `2026-12-20T10:42:15` → `12/20 10:42:15` */
function localText(local: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(local);
  return match ? `${shortDate(match[1])} ${match[2]}` : local;
}

/** The device's or the file's own words, when the entry has some. */
function detailText(entry: DateOverrideAuditEntry): string {
  return [entry.message, entry.detail].filter((text) => typeof text === "string" && text !== "").join(" · ");
}

/** `date-override-audit.jsonl`, newest first — of one override, or all of it. */
export function HistoryDialog({
  target,
  onClose,
}: {
  target: { id: string; title: string } | "all";
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const readOverrideAudit = useDateOverrideStore((state) => state.readOverrideAudit);
  const [entries, setEntries] = useState<DateOverrideAuditEntry[] | "loading" | "failed">("loading");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let gone = false;
    void readOverrideAudit().then((read) => {
      if (!gone) setEntries(read ?? "failed");
    });
    return () => {
      gone = true;
    };
  }, [readOverrideAudit]);

  const shown = Array.isArray(entries)
    ? entries.filter((entry) => target === "all" || entry.override_ids?.includes(target.id))
    : [];
  const header = "px-2 py-1.5 text-left font-medium text-muted-foreground";
  const cell = "px-2 py-1 align-top";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} size="lg" initialFocusRef={closeRef}>
      <DialogHeader>
        <DialogTitle>
          {target === "all" ? t("DateOverride_History_Title") : t("DateOverride_History_Title_One", { title: target.title })}
        </DialogTitle>
        <DialogDescription>{t("DateOverride_Side_Audit")}</DialogDescription>
      </DialogHeader>
      <DialogBody className="text-xs">
        {shown.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              entries === "loading"
                ? "DateOverride_History_Loading"
                : entries === "failed"
                  ? "DateOverride_History_Failed"
                  : "DateOverride_History_Empty",
            )}
          </p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={header}>{t("DateOverride_History_Time")}</th>
                <th scope="col" className={header}>{t("DateOverride_Table_Device")}</th>
                <th scope="col" className={header}>{t("DateOverride_History_Event")}</th>
                <th scope="col" className={header}>{t("DateOverride_History_Detail")}</th>
                <th scope="col" className={header}>{t("DateOverride_History_Actor")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry, index) => (
                <tr key={`${entry.ts}-${index}`} className="border-b border-border">
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>{localText(entry.local)}</td>
                  <td className={cell}>{entry.device_id === undefined ? "—" : deviceIdText(entry.device_id)}</td>
                  <td className={cell}>{EVENT_KEY[entry.event] ? t(EVENT_KEY[entry.event]) : entry.event}</td>
                  <td className={`${cell} wrap-anywhere text-muted-foreground`}>{detailText(entry) || "—"}</td>
                  <td className={`${cell} wrap-anywhere text-muted-foreground`}>{entry.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DialogBody>
      <DialogFooter>
        <Button ref={closeRef} variant="outline" onClick={onClose}>
          {t("DateOverride_History_Close")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
