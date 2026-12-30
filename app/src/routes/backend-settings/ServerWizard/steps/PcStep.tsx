import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { systemHostname } from "@/ipc/app";
import { cn } from "@/lib/cn";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { hostOf, type StepProps } from "../constants";
import { effectiveStoreName, normalizeStoreName } from "../commitPlan";
import { ErrorBlock } from "../ErrorBlock";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

type NameSource = "user" | "hostname" | "store";

const sameName = (a: string | null, b: string | null) =>
  (a ?? "").trim() !== "" && (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

/**
 * Screen 4 (§B.6): which PC of the store this is, and its name. An existing store's PCs are an
 * always-visible radio list (+ "새 PC로 등록"); the saved PC id preselects its PC (branch A), else
 * a new PC with a proposed name (branch B) — the computer name (S2) or `{store} PC {n}`. Picking
 * a PC only sets the local choice; the server changes only on 등록하기 (a rename, or a new PC).
 * No software-version field: Rust reports the app version.
 */
export function PcStep({ state, dispatch, onBack, onLater, onRetryDetail }: StepProps & { onRetryDetail: () => void }) {
  const { t } = useTranslation();
  const savedPcId = useBackendSettingsStore((s) => s.pcId);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const isExistingStore = state.store.choice?.kind === "existing";
  const detail = isExistingStore ? state.store.detail : null;
  const loading = isExistingStore && !detail && state.store.load.status !== "error";
  const pcs = detail?.pcs ?? [];
  // An existing store's name is the server's as is; only the PC name proposed from it is tidied.
  const storeName = normalizeStoreName(effectiveStoreName(state));
  const storeDefault = t("RegWizard_Pc_DefaultName", { store: storeName, n: pcs.length + 1 });

  const initialChoice = state.pc.choice;
  const [existingId, setExistingId] = useState<string | null>(
    initialChoice?.kind === "existing" ? initialChoice.pcId : null,
  );
  const [name, setName] = useState(
    initialChoice?.kind === "existing" ? initialChoice.rename : initialChoice?.kind === "new" ? initialChoice.name : "",
  );
  const [nameSource, setNameSource] = useState<NameSource | null>(initialChoice ? "user" : null);
  const [hostname, setHostname] = useState("");
  // The new-PC name as last seen, restored when 「새 PC로 등록」 is picked again.
  const [newDraft, setNewDraft] = useState<{ name: string; source: NameSource | null } | null>(
    initialChoice?.kind === "new" ? { name: initialChoice.name, source: "user" } : null,
  );
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const sourceRef = useRef(nameSource);
  sourceRef.current = nameSource;

  // Once the store detail is in: branch A when this PC is one of its PCs, else a proposed name.
  // The computer name is also read for the "같은 이름" hint on the PC list.
  useEffect(() => {
    if (loading) {
      return;
    }
    if (!initialChoice) {
      const saved = pcs.find((pc) => pc.pcId === savedPcId);
      if (saved) {
        setExistingId(saved.pcId);
        setName(saved.pcName ?? "");
        setNameSource("user");
        sourceRef.current = "user";
      } else {
        setName(storeDefault);
        setNameSource("store");
        sourceRef.current = "store";
      }
    }
    let cancelled = false;
    systemHostname()
      .then((reported) => {
        if (cancelled) {
          return;
        }
        const host = reported.trim();
        setHostname(host);
        // Only replaces the proposal while the user has not typed over it.
        if (host && sourceRef.current === "store") {
          setName(host);
          setNameSource("hostname");
        }
      })
      .catch(() => {
        // No Tauri backend — the store-based name stays.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once when loading finishes; later prop changes must not reset the user's choice
  }, [loading]);

  const existing = pcs.find((pc) => pc.pcId === existingId) ?? null;
  const duplicate = !existing && name.trim() !== "" && pcs.some((pc) => sameName(pc.pcName, name));

  const pickExisting = (pcId: string) => {
    const pc = pcs.find((candidate) => candidate.pcId === pcId);
    if (!pc) {
      return;
    }
    if (!existing) {
      setNewDraft({ name, source: nameSource });
    }
    setExistingId(pc.pcId);
    setName(pc.pcName ?? "");
    setNameSource("user");
    setError(null);
  };

  const pickNew = () => {
    setExistingId(null);
    setError(null);
    if (newDraft) {
      setName(newDraft.name);
      setNameSource(newDraft.source);
    } else if (hostname) {
      setName(hostname);
      setNameSource("hostname");
    } else {
      setName(storeDefault);
      setNameSource("store");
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

  const optionClass = (checked: boolean) =>
    cn(
      "flex cursor-pointer items-start gap-3 px-3 py-1.5 text-sm",
      checked && "bg-muted",
    );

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
          {pcs.length > 0 && (
            <fieldset role="radiogroup" aria-labelledby="wizard-pc-choice-legend" aria-describedby="wizard-pc-choice-help" className="space-y-1">
              <legend id="wizard-pc-choice-legend" className="text-sm font-medium">
                {t("RegWizard_Pc_ChoiceLegend")}
              </legend>
              <p id="wizard-pc-choice-help" className="text-xs text-muted-foreground">
                {t("RegWizard_Pc_ChoiceHelp")}
              </p>
              <div className="divide-y divide-border rounded-md border border-border">
                {pcs.map((pc) => {
                  const checked = existingId === pc.pcId;
                  return (
                    <label key={pc.pcId} className={optionClass(checked)}>
                      <input
                        type="radio"
                        name="wizard-pc-choice"
                        value={pc.pcId}
                        className="mt-0.5"
                        checked={checked}
                        onChange={() => pickExisting(pc.pcId)}
                      />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{pc.pcName ?? pc.pcId}</span>
                        <span className="text-xs text-muted-foreground">
                          {t("RegWizard_Pc_OptionDevices", { count: pc.objects.length })}
                        </span>
                        {pc.pcId === savedPcId && (
                          <span className="rounded-full bg-[var(--conn-success-bg)] px-2 py-0.5 text-xs text-[var(--conn-success-fg)]">
                            {t("RegWizard_Pc_ThisComputerBadge")}
                          </span>
                        )}
                        {sameName(pc.pcName, hostname) && (
                          <span className="text-xs text-[var(--conn-caution-fg)]">{t("RegWizard_Pc_HostnameMatch")}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
                <label className={optionClass(existingId === null)}>
                  <input
                    type="radio"
                    name="wizard-pc-choice"
                    value="new"
                    className="mt-0.5"
                    checked={existingId === null}
                    onChange={pickNew}
                  />
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{t("RegWizard_Pc_OptionNew")}</span>
                    <span className="text-xs text-muted-foreground">{t("RegWizard_Pc_OptionNewHelp")}</span>
                  </span>
                </label>
              </div>
            </fieldset>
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
        </>
      )}
    </WizardFrame>
  );
}
