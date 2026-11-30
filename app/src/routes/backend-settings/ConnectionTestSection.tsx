import { useEffect, useRef } from "react";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { trafficExportLog } from "@/ipc/diagnostics";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import {
  troubleshootingForConnectionTest,
  troubleshootingForConnectionTestReport,
} from "@/manual/troubleshootingLinks";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useConnectionTestStore } from "@/stores/connectionTestStore";
import { useToastStore } from "@/stores/toastStore";
import {
  CONNECTION_TEST_STEP_ORDER,
  codeCauseKey,
  codeHintKey,
  formatConnectionTestLog,
  missingMappingsCountFromDetail,
  normalizeTxtSavePath,
  skewSecondsFromDetail,
  statusLabelKey,
  stepLabelKey,
} from "./connectionTestFormat";
import { useConnectionTestEvents } from "./useConnectionTestEvents";
import type { BackendConnectionTestOverallDto } from "@/ipc/BackendConnectionTestOverallDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";

const STATUS_COLOR: Record<BackendConnectionTestStepDto["status"] | "Pending", string> = {
  Pass: "text-[var(--conn-success-fg)]",
  Warn: "text-[var(--conn-caution-fg)]",
  Fail: "text-[var(--conn-critical)]",
  Skip: "text-muted-foreground",
  Pending: "text-muted-foreground",
};

const OVERALL_COLOR: Record<BackendConnectionTestOverallDto, string> = {
  Pass: "text-[var(--conn-success-fg)]",
  Warn: "text-[var(--conn-caution-fg)]",
  Fail: "text-[var(--conn-critical)]",
  Cancelled: "text-muted-foreground",
};

/** One row per `CONNECTION_TEST_STEP_ORDER` id — always ten rows, reused by the §7 extras. */
export function ConnectionTestSteps({
  steps,
  running,
}: {
  steps: BackendConnectionTestStepDto[];
  running: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-2">
      {CONNECTION_TEST_STEP_ORDER.map((id) => {
        const row = steps.find((step) => step.id === id);
        const status = row?.status ?? (running ? "Pending" : null);

        return (
          <div
            key={id}
            data-testid={`connection-test-row-${id}`}
            data-status={row?.status ?? (running ? "Pending" : "")}
            className="flex flex-col gap-0.5 border-b border-border pb-2 last:border-0 last:pb-0"
          >
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2">
                <span className={status ? STATUS_COLOR[status] : STATUS_COLOR.Pending}>
                  {status ? t(statusLabelKey(status)) : ""}
                </span>
                <span>{t(stepLabelKey(id))}</span>
              </span>
              {row?.elapsedMs != null && (
                <span className="text-xs text-muted-foreground">
                  {t("BackendTest_Elapsed", { ms: Math.round(row.elapsedMs) })}
                </span>
              )}
            </div>
            {row?.detail && <div className="wrap-anywhere font-mono text-xs text-muted-foreground">{row.detail}</div>}
            {row?.code && (
              <div className="text-xs text-muted-foreground">
                <div>
                  {t("BackendTest_Cause_Label")}:{" "}
                  {t(codeCauseKey(row.code), {
                    seconds: skewSecondsFromDetail(row.detail) ?? undefined,
                    count: missingMappingsCountFromDetail(row.detail) ?? undefined,
                  })}
                </div>
                {t(codeHintKey(row.code), { defaultValue: "" }) && (
                  <div>
                    {t("BackendTest_Hint_Label")}: {t(codeHintKey(row.code), { defaultValue: "" })}
                  </div>
                )}
              </div>
            )}
            {(row?.status === "Fail" || row?.status === "Warn") && (
              <div>
                <TroubleshootLink link={troubleshootingForConnectionTest(id, row.code)} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The "서버 연결 테스트" card — mounted once, on Diagnostics › 연결 상태 (§A3). */
export function ConnectionTestSection() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  useConnectionTestEvents();

  const baseUrl = useBackendSettingsStore((state) => state.baseUrl);
  const bearerToken = useBackendSettingsStore((state) => state.bearerToken);
  const apiKeyPresent = useBackendSettingsStore((state) => state.apiKeyPresent);

  const running = useConnectionTestStore((state) => state.running);
  const steps = useConnectionTestStore((state) => state.steps);
  const report = useConnectionTestStore((state) => state.report);
  const errorMessage = useConnectionTestStore((state) => state.errorMessage);
  const run = useConnectionTestStore((state) => state.run);
  const cancel = useConnectionTestStore((state) => state.cancel);

  // [EXTRA] the rail's "Server" dot navigates here with `autoRun` set, so the operator lands on
  // a result instead of an empty card. The state is cleared right away so going back/forward or
  // remounting this page never re-triggers the run. `autoRanRef` (rather than `running`, which is
  // a stale closure value within a single effect pass) guards against React StrictMode's
  // dev-mode double effect invocation calling `run()` twice before either call's state commits;
  // `run()` itself also no-ops synchronously when already running, as a second line of defense.
  const autoRanRef = useRef(false);
  useEffect(() => {
    const state = location.state as { autoRun?: boolean } | null;
    if (!state?.autoRun || autoRanRef.current) {
      return;
    }
    autoRanRef.current = true;
    navigate(location.pathname, { replace: true, state: null });
    void run({ baseUrl, bearerToken });
    // Runs once on mount only — re-running on every `baseUrl`/`bearerToken` edit would restart
    // the test mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopyLog = async () => {
    if (!report) {
      return;
    }
    try {
      await writeText(formatConnectionTestLog(report, t));
      useToastStore.getState().show(t("BackendTest_LogCopied"), { variant: "success" });
    } catch {
      // No Tauri backend (tests / web preview) — nothing to show beyond the attempt.
    }
  };

  // [EXTRA] saves the same text `handleCopyLog` puts on the clipboard, to a file.
  const handleSaveLog = async () => {
    if (!report) {
      return;
    }
    try {
      const path = await save({
        defaultPath: "server-connection-test.txt",
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (path === null) {
        return;
      }
      await trafficExportLog(normalizeTxtSavePath(path), formatConnectionTestLog(report, t));
    } catch {
      // trafficExportLog already toasts via ipc/invoke.ts; nothing more to show here.
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-border p-4">
      <div>
        <h2 className="text-sm font-semibold">{t("BackendTest_Header.Text")}</h2>
        <p className="text-xs text-muted-foreground">{t("BackendTest_Desc.Text")}</p>
      </div>

      {!apiKeyPresent && (
        <p className="text-xs text-muted-foreground">{t("BackendTest_NoApiKey_Notice")}</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={running}
          pending={running}
          icon={<Activity size={14} aria-hidden="true" />}
          onClick={() => void run({ baseUrl, bearerToken })}
        >
          {running ? t("BackendTest_Running_Button") : t("BackendTest_Run_Button")}
        </Button>
        {running && (
          <Button type="button" variant="outline" onClick={() => void cancel()}>
            {t("BackendTest_Cancel_Button")}
          </Button>
        )}
        {report && (
          <Button type="button" variant="outline" onClick={() => void handleCopyLog()}>
            {t("BackendTest_CopyLog_Button")}
          </Button>
        )}
        {report && (
          <Button type="button" variant="outline" onClick={() => void handleSaveLog()}>
            {t("BackendTest_SaveLog_Button")}
          </Button>
        )}
      </div>

      {running && <Progress value={0} indeterminate />}

      <ConnectionTestSteps steps={steps} running={running} />

      {report && (
        <div className="space-y-1 text-sm">
          <p className={OVERALL_COLOR[report.overall]}>
            {t(`BackendTest_Overall_${report.overall}`, { totalMs: Math.round(report.totalMs) })}
            {(report.overall === "Fail" || report.overall === "Warn") && (
              <>
                {" "}
                <TroubleshootLink link={troubleshootingForConnectionTestReport(report.steps)} />
              </>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("BackendTest_Target", { url: report.targetUrl })}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("BackendTest_Credentials", {
              apiKey: t(report.apiKeyPresent ? "BackendTest_Credential_Set" : "BackendTest_Credential_Unset"),
              bearer: t(report.bearerPresent ? "BackendTest_Credential_Set" : "BackendTest_Credential_Unset"),
            })}
          </p>
        </div>
      )}

      {errorMessage && <p className="text-sm text-[var(--conn-critical)]">{errorMessage}</p>}
    </section>
  );
}
