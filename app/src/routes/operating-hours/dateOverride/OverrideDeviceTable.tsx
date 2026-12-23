import { useTranslation } from "react-i18next";
import { Check, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import type { DateOverrideSnapshot } from "@/ipc/dateOverride";
import { cn } from "@/lib/cn";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { deviceIdText } from "../devicePane/model";
import { MAX_ATTEMPTS, type DevicePhase, type OverrideDeviceView } from "./model";
import { StatusChip, type StatusTone } from "./StatusChip";
import { daysText, whenText } from "./text";

const PHASE_TONE: Record<DevicePhase, StatusTone> = {
  verified: "success",
  waiting: "outline",
  verifying: "active",
  retrying: "caution",
  failed: "critical",
  held: "held",
};

const PHASE_KEY: Record<DevicePhase, string> = {
  verified: "DateOverride_Status_Verified",
  waiting: "DateOverride_Status_Waiting",
  verifying: "DateOverride_Status_Verifying",
  retrying: "DateOverride_Status_Retrying",
  failed: "DateOverride_Status_Failed",
  held: "DateOverride_Status_BaselineUnknown",
};

/** The phases that read differently while the device is going back to its weekly baseline. */
const RESTORING_KEY: Partial<Record<DevicePhase, string>> = {
  verified: "DateOverride_Status_Restored_Device",
  verifying: "DateOverride_Status_RestoreVerifying_Device",
  retrying: "DateOverride_Status_RestoreRetrying",
};

/** One override's devices: the SET answer, the MT_SC.TXT check, where that leaves the device, and the next automatic try. */
export function OverrideDeviceTable({
  snapshot,
  devices,
  label,
}: {
  snapshot: DateOverrideSnapshot;
  devices: OverrideDeviceView[];
  label: string;
}) {
  const { t } = useTranslation();
  const header = "px-2.5 py-1.5 text-left font-medium text-muted-foreground";
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table aria-label={label} className="w-full min-w-[38rem] text-xs">
        <thead className="bg-muted">
          <tr>
            <th scope="col" className={header}>{t("DateOverride_Table_Device")}</th>
            <th scope="col" className={header}>{t("DateOverride_Table_Step1")}</th>
            <th scope="col" className={header}>{t("DateOverride_Table_Step2")}</th>
            <th scope="col" className={header}>{t("DateOverride_Table_Status")}</th>
            <th scope="col" className={header}>{t("DateOverride_Table_NextRetry")}</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => (
            <DeviceRow key={device.deviceId} snapshot={snapshot} device={device} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeviceRow({ snapshot, device }: { snapshot: DateOverrideSnapshot; device: OverrideDeviceView }) {
  const { t } = useTranslation();
  const name = useDeviceDisplayName(device.deviceId);
  const retryOverrideDevice = useDateOverrideStore((state) => state.retryOverrideDevice);
  const { phase, restoring, job } = device;
  const time = (iso: string | null, seconds = false) =>
    whenText(iso, { today: snapshot.today, timeZoneId: snapshot.timeZoneId, seconds }, t);
  const cell = "px-2.5 py-1 align-middle";

  return (
    <tr
      className={cn(
        "border-t border-border",
        phase === "retrying" && "bg-[var(--conn-caution-bg)]",
        phase === "failed" && "bg-[var(--danger-subtle)]",
      )}
    >
      <th scope="row" className={cn(cell, "whitespace-nowrap text-left font-normal")}>
        <span className="font-semibold">{deviceIdText(device.deviceId)}</span> {name}
      </th>
      <td className={cell}>
        <SetCell device={device} time={time} />
      </td>
      <td className={cell}>
        <ReadbackCell device={device} time={time} />
      </td>
      <td className={cell}>
        <StatusChip tone={PHASE_TONE[phase]}>
          {t((restoring && RESTORING_KEY[phase]) || PHASE_KEY[phase], {
            attempt: job?.attempt ?? 1,
            max: MAX_ATTEMPTS,
          })}
        </StatusChip>
      </td>
      <td className={cn(cell, "whitespace-nowrap")}>
        <span className="flex items-center gap-2">
          {(phase === "retrying" || phase === "failed") && job?.nextAttemptAt
            ? t("DateOverride_Cell_NextAuto", { time: time(job.nextAttemptAt) })
            : "—"}
          {phase === "failed" && (
            <Button
              variant="outline"
              size="xs"
              className="bg-background"
              aria-label={t("DateOverride_Action_Resend_Device", { device: `${deviceIdText(device.deviceId)} ${name}` })}
              onClick={() => void retryOverrideDevice(device.deviceId)}
              icon={<RotateCw size={12} aria-hidden="true" />}
            >
              {t("DateOverride_Action_Resend")}
            </Button>
          )}
        </span>
      </td>
    </tr>
  );
}

type TimeText = (iso: string | null, seconds?: boolean) => string;

function Outcome({ ok, children, title }: { ok: boolean; children: string; title?: string }) {
  const Icon = ok ? Check : X;
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 font-medium",
        ok ? "text-[var(--conn-success-fg)]" : "text-[var(--conn-critical)]",
      )}
    >
      <Icon size={12} aria-hidden="true" className="shrink-0" />
      {children}
    </span>
  );
}

const NO_RESPONSE = "No response from device.";

/** Step 1. The device's own (English) words stay in the hover text. */
function SetCell({ device: { phase, job }, time }: { device: OverrideDeviceView; time: TimeText }) {
  const { t } = useTranslation();
  const set = job?.lastSet;
  if (!set) return <>—</>;
  if (set.ok) return <Outcome ok>{t("DateOverride_Cell_Ok", { time: time(set.at, true) })}</Outcome>;
  const attempt = { attempt: job.attempt, max: MAX_ATTEMPTS };
  return (
    <Outcome ok={false} title={deviceErrorDetail(set.message)}>
      {set.message !== NO_RESPONSE
        ? t("DateOverride_Cell_SetRefused", attempt)
        : phase === "failed"
          ? t("DateOverride_Cell_NoResponse_Exhausted", { count: job.attempt })
          : t("DateOverride_Cell_NoResponse", attempt)}
    </Outcome>
  );
}

/** Step 2. Without a job of its own a verified device still says when its MT_SC.TXT was last read. */
function ReadbackCell({ device: { phase, job, verifiedAt }, time }: { device: OverrideDeviceView; time: TimeText }) {
  const { t } = useTranslation();
  if (phase === "verified" && verifiedAt) {
    return <Outcome ok>{t("DateOverride_Cell_Match", { time: time(verifiedAt, true) })}</Outcome>;
  }
  if (job?.lastSet && !job.lastSet.ok) return <>{t("DateOverride_Cell_SkippedAfterStep1")}</>;
  const read = job?.lastReadback;
  if (!read) return <>—</>;
  if (read.matched) return <Outcome ok>{t("DateOverride_Cell_Match", { time: time(read.at, true) })}</Outcome>;
  return (
    <Outcome ok={false} title={deviceErrorDetail(read.message)}>
      {read.matched === null
        ? t("DateOverride_Cell_ReadFailed", { attempt: job.attempt, max: MAX_ATTEMPTS })
        : t("DateOverride_Cell_Mismatch", { days: daysText(read.mismatchDays, t) })}
    </Outcome>
  );
}
