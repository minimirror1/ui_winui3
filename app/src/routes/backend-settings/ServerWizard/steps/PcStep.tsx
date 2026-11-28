import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2 } from "lucide-react";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import { systemHostname } from "@/ipc/app";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { hostOf, type StepProps } from "../constants";
import { effectiveStoreName } from "../commitPlan";
import { ErrorBlock } from "../ErrorBlock";
import { euroParticle } from "../format";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

/**
 * Screen 4 (§B.6): the name this PC is registered under. Reuses the existing registration when
 * the saved PC id is one of the store's PCs (branch A), else proposes a name (branch B) — the
 * computer name (S2) or `{store} PC {n}`. No software-version field: Rust reports the app version.
 */
export function PcStep({ state, dispatch, onBack, onLater, onRetryDetail }: StepProps & { onRetryDetail: () => void }) {
  const { t } = useTranslation();
  const savedPcId = useBackendSettingsStore((s) => s.pcId);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const isExistingStore = state.store.choice?.kind === "existing";
  const detail = isExistingStore ? state.store.detail : null;
  const loading = isExistingStore && !detail && state.store.load.status !== "error";
  const pcs = detail?.pcs ?? [];
  const storeName = effectiveStoreName(state);
  const storeDefault = t("RegWizard_Pc_DefaultName", { store: storeName, n: pcs.length + 1 });

  const initialChoice = state.pc.choice;
  const [existingId, setExistingId] = useState<string | null>(
    initialChoice?.kind === "existing" ? initialChoice.pcId : null,
  );
  const [name, setName] = useState(
    initialChoice?.kind === "existing" ? initialChoice.rename : initialChoice?.kind === "new" ? initialChoice.name : "",
  );
  const [nameSource, setNameSource] = useState<"user" | "hostname" | "store" | null>(initialChoice ? "user" : null);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const sourceRef = useRef(nameSource);
  sourceRef.current = nameSource;

  // Once the store detail is in: branch A when this PC is one of its PCs, else a proposed name.
  useEffect(() => {
    if (loading || initialChoice) {
      return;
    }
    const saved = pcs.find((pc) => pc.pcId === savedPcId);
    if (saved) {
      setExistingId(saved.pcId);
      setName(saved.pcName ?? "");
      setNameSource("user");
      return;
    }
    setName(storeDefault);
    setNameSource("store");
    sourceRef.current = "store";
    let cancelled = false;
    systemHostname()
      .then((hostname) => {
        // Only replaces the proposal while the user has not typed over it.
        if (!cancelled && hostname.trim() && sourceRef.current === "store") {
          setName(hostname.trim());
          setNameSource("hostname");
        }
      })
      .catch(() => {
        // No Tauri backend — the store-based name stays.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const existing = pcs.find((pc) => pc.pcId === existingId) ?? null;
  const duplicate =
    !existing && name.trim() !== "" && pcs.some((pc) => (pc.pcName ?? "").trim().toLowerCase() === name.trim().toLowerCase());

  const pickPrevious = (pcId: string) => {
    const pc = pcs.find((candidate) => candidate.pcId === pcId);
    if (pc) {
      setExistingId(pc.pcId);
      setName(pc.pcName ?? "");
      setNameSource("user");
      setError(null);
    }
  };

  const proceed = () => {
    if (!name.trim()) {
      setError(t("RegWizard_Pc_Required"));
      nameRef.current?.focus();
      return;
    }
    dispatch({
      type: "PC_CHOICE",
      choice: existing
        ? { kind: "existing", pcId: existing.pcId, pcName: existing.pcName ?? "", rename: name.trim() }
        : { kind: "new", name: name.trim() },
    });
    dispatch({ type: "NEXT" });
  };

  const help =
    existing
      ? t("RegWizard_Pc_RenameHelp")
      : nameSource === "hostname"
        ? t("RegWizard_Pc_HelpHostname")
        : nameSource === "store"
          ? t("RegWizard_Pc_HelpStore")
          : undefined;

  return (
    <WizardFrame
      mode={state.mode}
      step="pc"
      title={t("RegWizard_Pc_Title")}
      description={t("RegWizard_Pc_Desc")}
      primary={{ label: t("RegWizard_Next"), onClick: proceed, busy: loading }}
      onBack={onBack}
      onLater={onLater}
    >
      {loading && <StatusLine tone="muted">{t("RegWizard_Loading")}</StatusLine>}
      {state.store.load.status === "error" && (
        <ErrorBlock
          error={state.store.load.error}
          variant="Store"
          host={hostOf(state.server.baseUrl)}
          apiKeyPresent={apiKeyPresent}
          actions={{ onRetry: onRetryDetail, onRefresh: () => dispatch({ type: "GOTO", step: "store" }) }}
        />
      )}

      {!loading && (
        <>
          {existing && (
            <div className="flex items-start gap-2 rounded-md bg-[var(--conn-success-bg)] p-3 text-sm text-[var(--conn-success-fg)]">
              <CheckCircle2 size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>
                {t("RegWizard_Pc_Existing", {
                  name: existing.pcName ?? existing.pcId,
                  nameEuro: euroParticle(existing.pcName ?? existing.pcId),
                })}
              </span>
            </div>
          )}
          <WizardField
            id="wizard-pc-name"
            label={t("RegWizard_Pc_NameLabel")}
            required
            help={help}
            error={error}
            warning={duplicate ? t("RegWizard_Pc_Duplicate") : null}
          >
            {(field) => (
              <Input
                {...field}
                ref={nameRef}
                className="w-full"
                placeholder={t("RegWizard_Pc_NamePlaceholder")}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setNameSource("user");
                }}
                onBlur={() => setError(name.trim() ? null : t("RegWizard_Pc_Required"))}
              />
            )}
          </WizardField>
          {existing && (
            <button
              type="button"
              className="text-sm underline"
              onClick={() => {
                setExistingId(null);
                setName(storeDefault);
                setNameSource("store");
              }}
            >
              {t("RegWizard_Pc_NewInstead")}
            </button>
          )}
          {pcs.length > 0 && !existing && (
            <Disclosure summary={t("RegWizard_Pc_PreviousToggle")} defaultOpen={duplicate}>
              <fieldset className="mt-2 space-y-2">
                <legend className="text-xs text-[hsl(var(--muted-foreground))]">{t("RegWizard_Pc_PreviousHelp")}</legend>
                {pcs.map((pc) => (
                  <label key={pc.pcId} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="wizard-pc-previous" checked={false} onChange={() => pickPrevious(pc.pcId)} />
                    <span>{pc.pcName ?? pc.pcId}</span>
                    <span className="text-xs text-[hsl(var(--muted-foreground))]">
                      {t("RegWizard_Pc_PreviousDevices", { count: pc.objects.length })}
                    </span>
                  </label>
                ))}
              </fieldset>
            </Disclosure>
          )}
        </>
      )}
    </WizardFrame>
  );
}
