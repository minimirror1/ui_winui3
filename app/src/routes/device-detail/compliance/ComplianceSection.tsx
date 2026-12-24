import { useState } from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { trafficExportLog } from "@/ipc/diagnostics";
import { formatDateTime } from "@/lib/format";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useComplianceStore } from "@/stores/complianceStore";
import type { ComplianceProgressDto } from "@/ipc/ComplianceProgressDto";
import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";
import type { ComplianceRowDto } from "@/ipc/ComplianceRowDto";
import type { ComplianceVerdictDto } from "@/ipc/ComplianceVerdictDto";
import { commandName, complianceCsv, complianceJson, noteText } from "./complianceReport";

export const COMPLIANCE_PROGRESS_EVENT = "device://compliance-progress";

/** The status colour of a verdict; the words carry the meaning, the colour only helps scanning. */
const VERDICT_TONE: Record<ComplianceVerdictDto, string> = {
  real_confirmed: "text-[var(--conn-success-fg)]",
  mock_suspected: "text-[var(--conn-caution-fg)]",
  responds_unverified: "",
  app_not_implemented: "text-[var(--conn-caution-fg)]",
  handler_present_only: "",
  missing: "text-[var(--conn-critical)]",
  spec_mismatch: "text-[var(--conn-critical)]",
  delivered_no_answer: "text-[var(--conn-critical)]",
  link_problem: "text-[var(--conn-critical)]",
  not_tested: "text-muted-foreground",
  cancelled: "text-muted-foreground",
};

/**
 * The Inspect tab's firmware compliance test: run it, watch it, read and export the result. The
 * test itself, and what it is allowed to send, is `commands::compliance`.
 */
export function ComplianceSection({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const [writeRestore, setWriteRestore] = useState(false);
  const runningDeviceId = useComplianceStore((state) => state.runningDeviceId);
  const progress = useComplianceStore((state) => state.progress);
  const report = useComplianceStore((state) => state.report);
  const errorMessage = useComplianceStore((state) => state.errorMessage);
  const running = runningDeviceId !== null;
  const shown = report?.deviceId === deviceId ? report : null;

  useTauriEvent<ComplianceProgressDto>(COMPLIANCE_PROGRESS_EVENT, (payload) =>
    useComplianceStore.getState().applyProgress(payload),
  );

  return (
    <section
      aria-labelledby="compliance-title"
      className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm"
    >
      <h2 id="compliance-title" className="font-semibold">
        {t("Compliance_Title")}
      </h2>
      <p className="text-xs text-muted-foreground">{t("Compliance_Description")}</p>

      <div className="space-y-1">
        <label className="flex items-center gap-2">
          <Switch checked={writeRestore} onCheckedChange={setWriteRestore} disabled={running} />
          {t("Compliance_WriteRestore")}
        </label>
        <p className="text-xs text-muted-foreground">{t("Compliance_WriteRestore_Help")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={running}
          onClick={() => void useComplianceStore.getState().run(deviceId, writeRestore)}
        >
          {t("Compliance_Run")}
        </Button>
        {running && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void useComplianceStore.getState().cancel()}
          >
            {t("Compliance_Cancel")}
          </Button>
        )}
      </div>

      {running && runningDeviceId !== deviceId && (
        <p role="status">{t("Compliance_OtherDevice", { id: runningDeviceId })}</p>
      )}
      {runningDeviceId === deviceId && (
        <div className="space-y-1">
          <Progress
            value={progress ? (progress.done / progress.total) * 100 : 0}
            label={
              progress
                ? t("Compliance_Progress", {
                    command: commandName(progress),
                    done: progress.done,
                    total: progress.total,
                  })
                : t("Compliance_Starting")
            }
          />
          <p className="text-xs text-muted-foreground">{t("Compliance_PollingPaused")}</p>
        </div>
      )}
      {!running && errorMessage && (
        <p role="alert" className="text-[var(--conn-critical)]">
          {errorMessage}
        </p>
      )}

      {shown && <Report report={shown} />}
    </section>
  );
}

function Report({ report }: { report: ComplianceReportDto }) {
  const { t, i18n } = useTranslation();

  const exportAs = async (extension: "csv" | "json") => {
    const stamp = new Date(report.startedAtMs).toISOString().slice(0, 19).replaceAll(/[-:]/g, "");
    const path = await save({
      defaultPath: `compliance-device${report.deviceId}-${stamp}.${extension}`,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (path === null) return;
    const content = extension === "csv" ? complianceCsv(report, t) : complianceJson(report, t);
    await trafficExportLog(path, content);
  };

  return (
    <div className="space-y-2">
      {report.target === "virtual_fixture" && (
        <p role="note" className="rounded-md border border-[var(--conn-critical)] p-2 font-semibold">
          {t("Compliance_VirtualWarning")}
        </p>
      )}
      {report.target === "vd" && (
        <p role="note" className="rounded-md border border-border p-2 font-semibold">
          {t("Compliance_VdNotice")}
        </p>
      )}
      {report.cancelled && <p role="status">{t("Compliance_PartialReport")}</p>}
      {report.notes.map((note) => (
        <p key={note.code} role="alert" className="text-[var(--conn-critical)]">
          {noteText(t, note)}
        </p>
      ))}
      <p className="text-xs text-muted-foreground">
        {[
          t(`Compliance_Target_${report.target}`),
          t("Compliance_Versions", {
            firmware: report.firmwareVersion ?? "-",
            protocol: report.protocolVersion ?? "-",
          }),
          t("Compliance_TestedAt", { time: formatDateTime(report.startedAtMs, i18n.language) }),
        ].join(" · ")}
      </p>
      <div className="flex flex-wrap gap-2">
        {(["csv", "json"] as const).map((extension) => (
          <Button
            key={extension}
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void exportAs(extension).catch(() => undefined)}
          >
            <Download aria-hidden="true" className="size-4" />
            {t(extension === "csv" ? "Compliance_ExportCsv" : "Compliance_ExportJson")}
          </Button>
        ))}
      </div>
      <table aria-label={t("Compliance_Results")} className="w-full table-fixed text-left text-xs">
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="w-[26%] py-1 pr-2">{t("Compliance_Col_Command")}</th>
            <th scope="col" className="w-[18%] py-1 pr-2">{t("Compliance_Col_Verdict")}</th>
            <th scope="col" className="w-[10%] py-1 pr-2">{t("Compliance_Col_Confidence")}</th>
            <th scope="col" className="py-1">{t("Compliance_Col_Evidence")}</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <Row key={row.opcode} row={row} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({ row }: { row: ComplianceRowDto }) {
  const { t } = useTranslation();
  return (
    <tr className="border-b border-border align-top">
      <th scope="row" className="py-1 pr-2 font-mono font-normal break-all">
        {commandName(row)}
      </th>
      <td className={`py-1 pr-2 font-semibold ${VERDICT_TONE[row.verdict]}`}>
        {t(`Compliance_Verdict_${row.verdict}`)}
      </td>
      <td className="py-1 pr-2">{t(`Compliance_Confidence_${row.confidence}`)}</td>
      <td className="py-1">
        <Disclosure summary={t("Compliance_Evidence")} className="[&>button]:text-xs">
          <ul className="mt-1 list-disc pl-4">
            {row.notes.map((note, index) => (
              <li key={index}>{noteText(t, note)}</li>
            ))}
          </ul>
          {row.exchanges.length === 0 ? (
            <p className="mt-1 text-muted-foreground">{t("Compliance_NoExchange")}</p>
          ) : (
            <ol className="mt-1 space-y-1 font-mono break-all text-muted-foreground">
              {row.exchanges.map((exchange, index) => (
                <li key={index}>
                  <div>
                    {exchange.purpose} · {exchange.outcome}
                    {exchange.errorCode === null ? "" : ` ${exchange.errorCode}`} · {exchange.latencyMs} ms
                  </div>
                  <div>TX {exchange.requestHex}</div>
                  {exchange.responseHex && <div>RX {exchange.responseHex}</div>}
                </li>
              ))}
            </ol>
          )}
        </Disclosure>
      </td>
    </tr>
  );
}
