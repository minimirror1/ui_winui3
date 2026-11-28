import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff } from "lucide-react";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiKeySetQuiet, backendConnectionTestQuiet } from "@/ipc/backend";
import { setApiKeyPromptSkipped } from "@/shell/apiKeyPromptSkip";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { classifyIpcError, isOffline, judgeKeyReport, OFFLINE_ERROR, type WizardError } from "../classifyWizardError";
import { hostOf, scrub, type StepProps } from "../constants";
import { ErrorBlock } from "../ErrorBlock";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

/**
 * Screen 2 (§B.4). The key lives only in this component's `useState`, is cleared the moment a
 * check starts, and is checked with `overrides.apiKey` *before* it is saved (S1) — a mistyped key
 * never replaces a working one. It is never put into wizard state, storage, toasts or errors.
 */
export function ApiKeyStep({ state, dispatch, onBack, onLater, onDone }: StepProps & { onDone: () => void }) {
  const { t } = useTranslation();
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const setBackendTasksAllowed = useBackendSettingsStore((s) => s.setBackendTasksAllowed);
  const [keyInput, setKeyInput] = useState("");
  const [show, setShow] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [trimmedNote, setTrimmedNote] = useState(false);
  const [canPaste, setCanPaste] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const check = state.key.check;
  const replacing = !apiKeyPresent || state.key.choice === "replace";
  const keyOnly = state.mode === "keyOnly";

  useEffect(() => {
    if (replacing) {
      inputRef.current?.focus();
    }
  }, [replacing]);

  const fail = (error: WizardError, typed: string) =>
    dispatch({ type: "KEY_CHECK", check: { status: "error", error: { ...error, raw: scrub(error.raw, typed) } } });

  const submit = async () => {
    if (check.status === "ok") {
      if (keyOnly) {
        onDone();
      } else {
        dispatch({ type: "NEXT" });
      }
      return;
    }
    let typed = "";
    if (replacing) {
      typed = keyInput.trim();
      if (typed === "") {
        setFieldError(t("RegWizard_Key_Required"));
        inputRef.current?.focus();
        return;
      }
      setTrimmedNote(typed !== keyInput);
      setFieldError(null);
      setKeyInput(""); // Gone from the box before anything else happens.
    }
    if (isOffline()) {
      fail(OFFLINE_ERROR, typed);
      return;
    }
    dispatch({ type: "KEY_CHECK", check: { status: "checking" } });
    try {
      const report = await backendConnectionTestQuiet({
        baseUrl: state.server.baseUrl,
        bearerToken: null,
        ...(replacing ? { apiKey: typed } : {}),
      });
      const verdict = judgeKeyReport(report);
      if (verdict.kind === "error") {
        fail(verdict.error, typed);
        return;
      }
    } catch (err) {
      fail(classifyIpcError(err), typed);
      return;
    }
    if (replacing) {
      try {
        const stored = await apiKeySetQuiet(typed);
        if (!stored) {
          fail({ key: "KeyStore", raw: null }, typed);
          return;
        }
      } catch (err) {
        fail({ key: "KeyStore", raw: classifyIpcError(err).raw }, typed);
        return;
      }
      useBackendSettingsStore.setState({ apiKeyPresent: true });
    }
    typed = "";
    // Same as the boot prompt's 저장: no prompt next launch, background services may start.
    setApiKeyPromptSkipped(false);
    setBackendTasksAllowed(true);
    dispatch({ type: "KEY_CHECK", check: { status: "ok", ms: null } });
    if (!keyOnly) {
      dispatch({ type: "NEXT" });
    }
  };

  const paste = async () => {
    try {
      const text = await readText();
      setKeyInput(text);
      inputRef.current?.focus();
    } catch {
      setCanPaste(false);
    }
  };

  const reenter = () => {
    if (apiKeyPresent) {
      dispatch({ type: "KEY_CHOICE", choice: "replace" });
    } else {
      dispatch({ type: "KEY_CHECK", check: { status: "idle" } });
    }
    inputRef.current?.focus();
  };

  const primaryLabel =
    check.status === "ok"
      ? keyOnly
        ? t("RegWizard_BackToSettings")
        : t("RegWizard_Next")
      : keyOnly
        ? t("RegWizard_Key_PrimarySave")
        : replacing
          ? t("RegWizard_Key_Primary")
          : t("RegWizard_Key_PrimaryKeep");

  return (
    <WizardFrame
      mode={state.mode}
      step="key"
      title={t("RegWizard_Key_Title")}
      description={t("RegWizard_Key_Desc")}
      primary={{ label: primaryLabel, onClick: () => void submit(), busy: check.status === "checking" }}
      onBack={onBack}
      onLater={onLater}
    >
      <div className="space-y-1 rounded-md bg-[hsl(var(--muted))] p-3 text-sm">
        <p className="font-medium">{t("RegWizard_Key_WhereTitle")}</p>
        <ul className="list-disc space-y-0.5 pl-5 text-xs">
          <li>{t("RegWizard_Key_Where1")}</li>
          <li>{t("RegWizard_Key_Where2")}</li>
          <li>{t("RegWizard_Key_Where3")}</li>
        </ul>
      </div>

      {apiKeyPresent && (
        <fieldset className="space-y-2">
          <legend className="text-sm text-[var(--conn-success-fg)]">{t("RegWizard_Key_Present")}</legend>
          {(["keep", "replace"] as const).map((choice) => (
            <label key={choice} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="wizard-key-choice"
                checked={state.key.choice === choice}
                onChange={() => dispatch({ type: "KEY_CHOICE", choice })}
              />
              {choice === "keep" ? t("RegWizard_Key_Keep") : t("RegWizard_Key_Replace")}
            </label>
          ))}
        </fieldset>
      )}

      {replacing && (
        <>
          <WizardField
            id="wizard-api-key"
            label={t("RegWizard_Key_Label")}
            help={t("RegWizard_Key_Help")}
            error={fieldError}
            warning={trimmedNote ? t("RegWizard_Key_Trimmed") : null}
          >
            {(field) => (
              <div className="flex items-center gap-2">
                <Input
                  {...field}
                  ref={inputRef}
                  type={show ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1"
                  placeholder={t("RegWizard_Key_Placeholder")}
                  value={keyInput}
                  onChange={(event) => setKeyInput(event.target.value)}
                />
                <Button
                  variant="outline"
                  size="md"
                  aria-pressed={show}
                  aria-label={show ? t("RegWizard_Key_Hide") : t("RegWizard_Key_Show")}
                  onClick={() => setShow((value) => !value)}
                >
                  {show ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </Button>
                {canPaste && (
                  <Button variant="outline" onClick={() => void paste()}>
                    {t("RegWizard_Key_Paste")}
                  </Button>
                )}
              </div>
            )}
          </WizardField>
          {apiKeyPresent && <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("RegWizard_Key_ReplaceNote")}</p>}
        </>
      )}

      {check.status === "checking" && <StatusLine tone="muted">{t("RegWizard_Key_Running")}</StatusLine>}
      {check.status === "ok" && (
        <StatusLine tone="success">{keyOnly ? t("RegWizard_Key_OkSaved") : t("RegWizard_Key_Ok")}</StatusLine>
      )}
      {check.status === "error" && (
        <ErrorBlock
          error={check.error}
          host={hostOf(state.server.baseUrl)}
          apiKeyPresent={apiKeyPresent}
          actions={{ onRetry: () => void submit(), onReenterKey: reenter }}
        />
      )}
    </WizardFrame>
  );
}
