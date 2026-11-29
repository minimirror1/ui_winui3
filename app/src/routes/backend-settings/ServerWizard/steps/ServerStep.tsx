import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import { backendConnectionTestQuiet, backendSaveSettingsQuiet } from "@/ipc/backend";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ConnectionTestSteps } from "../../ConnectionTestSection";
import {
  classifyIpcError,
  isOffline,
  judgeServerReport,
  OFFLINE_ERROR,
  type ReportVerdict,
  type WizardError,
} from "../classifyWizardError";
import { DEFAULT_BASE_URL, hostOf, isValidServerUrl, type StepProps } from "../constants";
import { ErrorBlock } from "../ErrorBlock";
import type { Check } from "../machine";
import { applySettingsToStore, currentSettingsDto } from "../useCommitRunner";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

const DEBOUNCE_MS = 400;

/** Screen 1 (§B.3): the default server, checked automatically; a custom address under a fold. */
export function ServerStep({ state, dispatch, onBack, onLater }: StepProps) {
  const { t } = useTranslation();
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const [urlText, setUrlText] = useState(state.server.baseUrl);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<WizardError | null>(null);
  const [report, setReport] = useState<BackendConnectionTestReportDto | null>(null);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const check = state.server.check;

  const runCheck = async (url: string): Promise<ReportVerdict | null> => {
    const trimmed = url.trim();
    if (trimmed !== state.server.baseUrl) {
      dispatch({ type: "SERVER_URL", baseUrl: trimmed });
    }
    if (!isValidServerUrl(trimmed)) {
      setFieldError(t("RegWizard_Field_Url"));
      inputRef.current?.focus();
      dispatch({ type: "SERVER_CHECK", check: { status: "error", error: { key: "BadUrl", raw: null } } });
      return null;
    }
    setFieldError(null);
    const mine = ++generation.current;
    if (isOffline()) {
      dispatch({ type: "SERVER_CHECK", check: { status: "error", error: OFFLINE_ERROR } });
      return null;
    }
    dispatch({ type: "SERVER_CHECK", check: { status: "checking" } });
    let next: Check;
    let verdict: ReportVerdict | null = null;
    try {
      const result = await backendConnectionTestQuiet({ baseUrl: trimmed, bearerToken: null });
      if (mine !== generation.current) {
        return null; // A newer address superseded this check.
      }
      setReport(result);
      verdict = judgeServerReport(result);
      next =
        verdict.kind === "ok"
          ? { status: "ok", ms: verdict.ms }
          : verdict.kind === "warn"
            ? { status: "warn", ms: verdict.ms, error: verdict.error }
            : { status: "error", error: verdict.error };
    } catch (err) {
      if (mine !== generation.current) {
        return null;
      }
      next = { status: "error", error: classifyIpcError(err) };
    }
    dispatch({ type: "SERVER_CHECK", check: next });
    return verdict;
  };

  // Checked once on arrival (also after a resume — check results are never persisted).
  useEffect(() => {
    if (check.status === "idle") {
      void runCheck(state.server.baseUrl);
    }
    return () => {
      if (debounce.current) {
        clearTimeout(debounce.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one check on arrival; later checks are debounced by the input handler
  }, []);

  const onBlur = () => {
    if (urlText.trim() === state.server.baseUrl) {
      return;
    }
    if (debounce.current) {
      clearTimeout(debounce.current);
    }
    debounce.current = setTimeout(() => void runCheck(urlText), DEBOUNCE_MS);
  };

  const resetToDefault = () => {
    setUrlText(DEFAULT_BASE_URL);
    void runCheck(DEFAULT_BASE_URL);
  };

  const proceed = async () => {
    if (debounce.current) {
      clearTimeout(debounce.current);
    }
    const url = urlText.trim();
    const passed = check.status === "ok" || check.status === "warn";
    if (url !== state.server.baseUrl || !passed) {
      const verdict = await runCheck(url);
      if (!verdict || verdict.kind === "error") {
        return;
      }
    }
    // The store list (screen 3) reads the *saved* base URL, so it is saved right here (§E.3).
    if (useBackendSettingsStore.getState().baseUrl !== url) {
      setSaving(true);
      setSaveError(null);
      try {
        const result = await backendSaveSettingsQuiet({ ...currentSettingsDto(), baseUrl: url });
        applySettingsToStore(result.settings);
      } catch (err) {
        setSaveError(classifyIpcError(err));
        return;
      } finally {
        setSaving(false);
      }
    }
    dispatch({ type: "NEXT" });
  };

  // An address edited but not yet checked reads "연결 확인하고 다음" again.
  const passed = (check.status === "ok" || check.status === "warn") && urlText.trim() === state.server.baseUrl;
  const isDefault = state.server.baseUrl === DEFAULT_BASE_URL;
  const errorActions = { onRetry: () => void runCheck(urlText), onResetUrl: isDefault ? undefined : resetToDefault };

  return (
    <WizardFrame
      mode={state.mode}
      step="server"
      title={t("RegWizard_Server_Title")}
      description={t("RegWizard_Server_Desc")}
      primary={{
        label: passed ? t("RegWizard_Next") : t("RegWizard_Server_Primary"),
        onClick: () => void proceed(),
        busy: check.status === "checking" || saving,
      }}
      onBack={onBack}
      onLater={onLater}
    >
      <div className="rounded-md border border-[hsl(var(--border))] p-3">
        <p className="text-sm font-medium">{t("RegWizard_Server_Default")}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{hostOf(DEFAULT_BASE_URL)}</p>
      </div>

      <Disclosure summary={t("RegWizard_Server_Custom")} defaultOpen={!isDefault}>
        <div className="mt-3 space-y-2">
          <WizardField id="wizard-server-url" label={t("RegWizard_Server_UrlLabel")} help={t("RegWizard_Server_UrlHelp")} error={fieldError}>
            {(field) => (
              <Input
                {...field}
                ref={inputRef}
                className="w-full"
                placeholder="https://example.com"
                value={urlText}
                onChange={(event) => setUrlText(event.target.value)}
                onBlur={onBlur}
              />
            )}
          </WizardField>
          {!isDefault && (
            <Button variant="link" size="inline" className="text-xs" onClick={resetToDefault}>
              {t("RegWizard_Server_ResetDefault")}
            </Button>
          )}
        </div>
      </Disclosure>

      {check.status === "checking" && <StatusLine tone="muted">{t("RegWizard_Server_CheckRunning")}</StatusLine>}
      {(check.status === "ok" || check.status === "warn") && (
        <StatusLine tone="success">
          {check.ms != null
            ? t("RegWizard_Server_CheckOk", { ms: Math.round(check.ms) })
            : t("RegWizard_Server_CheckOkNoMs")}
        </StatusLine>
      )}
      {check.status === "warn" && <ErrorBlock error={check.error} host={hostOf(state.server.baseUrl)} />}
      {check.status === "error" && (
        <ErrorBlock
          error={check.error}
          variant="Server"
          host={hostOf(state.server.baseUrl)}
          apiKeyPresent={apiKeyPresent}
          actions={errorActions}
        />
      )}
      {saveError && <ErrorBlock error={saveError} apiKeyPresent={apiKeyPresent} actions={{ onRetry: () => void proceed() }} />}

      {report && check.status !== "checking" && (
        <Disclosure summary={t("RegWizard_Server_StepDetails")} className="text-xs">
          <div className="mt-2">
            <ConnectionTestSteps steps={report.steps} running={false} />
          </div>
        </Disclosure>
      )}
    </WizardFrame>
  );
}
