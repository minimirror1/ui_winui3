import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import i18n from "@/i18n";
import { hasTauriBackend } from "@/ipc/app";
import {
  legacyImportApply,
  legacyImportDecline,
  legacyImportPreview,
  legacyImportStatus,
  legacyRemovalDecline,
  legacyRemovalRun,
} from "@/ipc/legacyImport";
import type { LegacyImportEntryDto } from "@/ipc/LegacyImportEntryDto";
import type { LegacyImportResultDto } from "@/ipc/LegacyImportResultDto";
import type { InlineError } from "@/stores/toastStore";
import { reloadImportedSettings } from "./reloadImportedSettings";

type Step =
  | { kind: "closed" }
  | { kind: "preview"; entries: LegacyImportEntryDto[]; sourcePath: string | null }
  | { kind: "summary"; result: LegacyImportResultDto }
  | { kind: "removalOffer" }
  | { kind: "removalDone"; outcome: "removed" | "notInstalled" };

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function ValueText({ entry }: { entry: LegacyImportEntryDto }) {
  const { t } = useTranslation();
  const { value } = entry;
  if (value.secret) return <span aria-label={t("LegacyImport_SecretMasked")}>••••</span>;
  if (value.flag !== null) return <>{value.flag ? t("LegacyImport_On") : t("LegacyImport_Off")}</>;
  if (value.count !== null) return <>{t("LegacyImport_Count", { count: value.count })}</>;
  if (value.text !== null) return <span className="wrap-anywhere">{value.text}</span>;
  return <span className="text-muted-foreground">—</span>;
}

function fieldLabel(field: string): string {
  return i18n.t(`LegacyImport_Field_${field}`, { defaultValue: field });
}

function actionText(entry: LegacyImportEntryDto): string {
  if (entry.action === "skip" && entry.reason) {
    return i18n.t(`LegacyImport_Reason_${entry.reason}`, { defaultValue: entry.reason });
  }
  return i18n.t(`LegacyImport_Action_${entry.action}`, { defaultValue: entry.action });
}

function EntryTable({ entries, showValue = true }: { entries: LegacyImportEntryDto[]; showValue?: boolean }) {
  const { t } = useTranslation();
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 pr-3 font-medium">{t("LegacyImport_Column_Field")}</th>
          {showValue && <th scope="col" className="py-1 pr-3 font-medium">{t("LegacyImport_Column_Value")}</th>}
          <th scope="col" className="py-1 font-medium">{t("LegacyImport_Column_Action")}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => (
          <tr key={entry.field} data-action={entry.action} className="border-t border-border align-top">
            <td className="py-1 pr-3">{fieldLabel(entry.field)}</td>
            {showValue && (
              <td className="py-1 pr-3">
                <ValueText entry={entry} />
              </td>
            )}
            <td className={entry.action === "import" ? "py-1 font-medium text-primary" : "py-1 text-muted-foreground"}>
              {actionText(entry)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The one-time offer to import the legacy WinUI3 app's settings, then (after a successful import,
 * while the old app is still installed) to remove it. Rust decides whether anything shows
 * (`legacy_import_status`, once-only record); this only renders the steps. Closing the dialog
 * (Esc, backdrop) counts as "no" for whichever question is open. Nothing renders off Windows, in
 * the web preview, or before `enabled` (the boot API-key prompt goes first).
 */
export function LegacyImportDialog({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>({ kind: "closed" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InlineError | null>(null);
  const [removalFailed, setRemovalFailed] = useState(false);
  const checked = useRef(false);

  useEffect(() => {
    if (!enabled || checked.current || !hasTauriBackend()) return;
    checked.current = true;
    void (async () => {
      try {
        const status = await legacyImportStatus();
        if (!status.supported) return;
        if (status.prompt === "import") {
          const preview = await legacyImportPreview();
          if (preview.found) {
            setStep({ kind: "preview", entries: preview.entries, sourcePath: preview.sourcePath });
          }
        } else if (status.prompt === "removal") {
          setStep({ kind: "removalOffer" });
        }
      } catch (err) {
        // Never block startup over this; it is asked again next launch.
        console.warn("legacy import status failed", err);
      }
    })();
  }, [enabled]);

  const close = useCallback(() => {
    setStep({ kind: "closed" });
    setError(null);
    setRemovalFailed(false);
  }, []);

  const declineImport = useCallback(() => {
    void legacyImportDecline().catch((err: unknown) => console.warn("legacy import decline failed", err));
    close();
  }, [close]);

  const declineRemoval = useCallback(() => {
    void legacyRemovalDecline().catch((err: unknown) => console.warn("legacy removal decline failed", err));
    close();
  }, [close]);

  const handleImport = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await legacyImportApply();
      await reloadImportedSettings();
      setStep({ kind: "summary", result });
    } catch (err) {
      setError({ message: t("LegacyImport_Error_ApplyFailed"), detail: errorText(err) });
    } finally {
      setPending(false);
    }
  };

  const handleRemove = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await legacyRemovalRun();
      if (result.outcome === "removed" || result.outcome === "notInstalled") {
        setRemovalFailed(false);
        setStep({ kind: "removalDone", outcome: result.outcome });
      } else if (result.outcome === "failed") {
        setRemovalFailed(true);
        setError({ message: t("LegacyImport_Error_RemoveFailed"), detail: result.detail ?? undefined });
      } else {
        close();
      }
    } catch (err) {
      setRemovalFailed(true);
      setError({ message: t("LegacyImport_Error_RemoveFailed"), detail: errorText(err) });
    } finally {
      setPending(false);
    }
  };

  const offersRemoval =
    step.kind === "removalOffer" || (step.kind === "summary" && step.result.removalAvailable);

  /** Esc / backdrop: "no" to the open question. Ignored while a call is running. */
  const handleOpenChange = (open: boolean) => {
    if (open || pending) return;
    if (step.kind === "preview") declineImport();
    else if (offersRemoval) declineRemoval();
    else close();
  };

  if (step.kind === "closed") return null;

  const removalButtons = (
    <>
      <Button variant="outline" onClick={declineRemoval} disabled={pending}>
        {t("LegacyImport_Keep")}
      </Button>
      <Button variant="danger" onClick={() => void handleRemove()} pending={pending}>
        {removalFailed ? t("LegacyImport_RemoveRetry") : t("LegacyImport_Remove")}
      </Button>
    </>
  );

  const removalOffer = (
    <section className="space-y-2" aria-labelledby="legacy-removal-title">
      <h3 id="legacy-removal-title" className="text-sm font-semibold">
        {t("LegacyImport_RemoveQuestion")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("LegacyImport_RemoveDesc")}</p>
    </section>
  );

  return (
    <Dialog open onOpenChange={handleOpenChange} size={step.kind === "preview" ? "lg" : "md"}>
      {step.kind === "preview" && (
        <>
          <DialogHeader>
            <DialogTitle>{t("LegacyImport_Title")}</DialogTitle>
            <DialogDescription>{t("LegacyImport_Question")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("LegacyImport_PreviewHint")}</p>
            <EntryTable entries={step.entries} />
            {step.sourcePath && (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {t("LegacyImport_Source", { path: step.sourcePath })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{t("LegacyImport_ManualHint")}</p>
            {error && <InlineAlert error={error} onDismiss={() => setError(null)} />}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={declineImport} disabled={pending}>
              {t("LegacyImport_Decline")}
            </Button>
            <Button onClick={() => void handleImport()} pending={pending}>
              {t("LegacyImport_Import")}
            </Button>
          </DialogFooter>
        </>
      )}

      {step.kind === "summary" && (
        <>
          <DialogHeader>
            <DialogTitle>{t("LegacyImport_DoneTitle")}</DialogTitle>
            <DialogDescription>
              {t("LegacyImport_DoneSummary", {
                imported: step.result.imported,
                kept: step.result.kept,
                same: step.result.same,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {step.result.notImported.length > 0 && (
              <section className="space-y-1" aria-labelledby="legacy-not-imported">
                <h3 id="legacy-not-imported" className="text-sm font-semibold">
                  {t("LegacyImport_NotImportedTitle")}
                </h3>
                <EntryTable entries={step.result.notImported} showValue={false} />
              </section>
            )}
            {step.result.restartRecommended && (
              <p className="text-sm">{t("LegacyImport_RestartRecommended")}</p>
            )}
            {step.result.removalAvailable && removalOffer}
            {error && <InlineAlert error={error} onDismiss={() => setError(null)} />}
          </DialogBody>
          <DialogFooter>
            {step.result.removalAvailable ? removalButtons : <Button onClick={close}>{t("LegacyImport_Close")}</Button>}
          </DialogFooter>
        </>
      )}

      {step.kind === "removalOffer" && (
        <>
          <DialogHeader>
            <DialogTitle>{t("LegacyImport_RemoveTitle")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {removalOffer}
            {error && <InlineAlert error={error} onDismiss={() => setError(null)} />}
          </DialogBody>
          <DialogFooter>{removalButtons}</DialogFooter>
        </>
      )}

      {step.kind === "removalDone" && (
        <>
          <DialogHeader>
            <DialogTitle>{t("LegacyImport_RemoveTitle")}</DialogTitle>
            <DialogDescription>
              {step.outcome === "removed" ? t("LegacyImport_Removed") : t("LegacyImport_AlreadyRemoved")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={close}>{t("LegacyImport_Close")}</Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
