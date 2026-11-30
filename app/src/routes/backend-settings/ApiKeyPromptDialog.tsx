import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { troubleshootToastAction } from "@/components/troubleshootToastAction";
import { troubleshootingForConnectionTestReport } from "@/manual/troubleshootingLinks";
import { setApiKeyPromptSkipped } from "@/shell/apiKeyPromptSkip";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useConnectionTestStore } from "@/stores/connectionTestStore";
import type { BackendConnectionTestOverallDto } from "@/ipc/BackendConnectionTestOverallDto";
import { useToastStore, type ToastVariant } from "@/stores/toastStore";

const OVERALL_TOAST_VARIANT: Record<BackendConnectionTestOverallDto, ToastVariant> = {
  Pass: "success",
  Warn: "warning",
  Fail: "error",
  Cancelled: "info",
};

export interface ApiKeyPromptDialogProps {
  open: boolean;
  /** Called once the dialog should close, whichever button triggered it. */
  onClose: () => void;
}

/**
 * Port of `BackendApiKeyPromptDialog` / `BackendApiKeyPromptViewModel`, shown by
 * `useBackendApiKeyBoot` at launch when no API key is stored yet (`App.xaml.cs:39-59`). Primary
 * (저장) saves the trimmed key through the shared `backendSettingsStore.setApiKey` action and —
 * **unlike WinUI, which saves unconditionally** — only flips the Phase 10 gate and closes once
 * the store confirms the key actually persisted; a failed save (e.g. the OS keyring rejects it)
 * keeps the dialog open with the error instead of silently reporting success. Closing without
 * saving — Esc, a backdrop click, or "API 키 없이 시작" — leaves the gate `false`, same as
 * declining in WinUI; "API 키 없이 시작" additionally persists a skip flag
 * (`shell/apiKeyPromptSkip.ts`) so `useBackendApiKeyBoot` does not reopen this prompt next launch.
 *
 * `apiKeyInput` is local state, never written anywhere else, and is cleared immediately after
 * the save attempt — the plaintext key never outlives this component's own input box.
 */
export function ApiKeyPromptDialog({ open, onClose }: ApiKeyPromptDialogProps) {
  const { t } = useTranslation();
  const setApiKey = useBackendSettingsStore((state) => state.setApiKey);
  const setBackendTasksAllowed = useBackendSettingsStore((state) => state.setBackendTasksAllowed);

  const [apiKeyInput, setApiKeyInput] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setApiKeyInput("");
      setError("");
      inputRef.current?.focus();
    }
  }, [open]);

  const canSave = apiKeyInput.trim() !== "";

  const handleSave = async () => {
    const trimmed = apiKeyInput.trim();
    await setApiKey(trimmed);
    setApiKeyInput("");

    if (useBackendSettingsStore.getState().apiKeyPresent) {
      setApiKeyPromptSkipped(false);
      setBackendTasksAllowed(true);
      onClose();
      // [EXTRA] so the operator learns within seconds of onboarding whether the server is
      // actually reachable, without having to visit Backend Settings first.
      void useConnectionTestStore
        .getState()
        .run(null)
        .then(() => {
          const r = useConnectionTestStore.getState().report;
          if (r) {
            useToastStore.getState().show(t(`BackendTest_Overall_${r.overall}`, { totalMs: Math.round(r.totalMs) }), {
              variant: OVERALL_TOAST_VARIANT[r.overall],
              action:
                r.overall === "Fail" || r.overall === "Warn"
                  ? troubleshootToastAction(troubleshootingForConnectionTestReport(r.steps))
                  : undefined,
            });
          }
        });
    } else {
      const failure = useBackendSettingsStore.getState().localStatusMessage;
      setError(failure ? t(failure.key, failure.params) : "");
    }
  };

  const handleStartWithoutKey = () => {
    setApiKeyPromptSkipped(true);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogHeader>
        <DialogTitle>{t("BackendApiKeyPrompt_Title")}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {t("BackendApiKeyPrompt_DescriptionWizard")}
        </p>
        <Input
          ref={inputRef}
          type="password"
          aria-label={t("BackendApiKeyPrompt_Title")}
          placeholder={t("BackendApiKeyPrompt_Placeholder")}
          value={apiKeyInput}
          onChange={(event) => setApiKeyInput(event.target.value)}
        />
        {error && <p className="text-sm text-[var(--conn-critical)]">{error}</p>}
      </DialogBody>

      <DialogFooter>
        <Button variant="outline" onClick={handleStartWithoutKey}>
          {t("BackendApiKeyPrompt_StartWithoutKeyButton")}
        </Button>
        <Button disabled={!canSave} onClick={() => void handleSave()}>
          {t("BackendApiKeyPrompt_SaveButton")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
