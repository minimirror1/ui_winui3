import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/InlineAlert";
import { Switch } from "@/components/ui/switch";
import { hasTauriBackend } from "@/ipc/app";
import { getStartupStatus, setStartupEnabled } from "@/ipc/settings";
import type { StartupStatusDto } from "@/ipc/StartupStatusDto";
import type { InlineError } from "@/stores/toastStore";
import { Field } from "./Field";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * "Launch at Windows startup" (시작프로그램 등록) — the HKCU Run value `acc_core::startup` owns. The switch
 * shows the registry as it is, never an optimistic guess: it is disabled while a change is pending, and after
 * a failure it shows the re-read state with the error inline. Not rendered where there is no Run key (off
 * Windows, the web preview, tests without a backend).
 */
export function StartupCard() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<StartupStatusDto | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<InlineError | null>(null);
  const backend = hasTauriBackend();

  useEffect(() => {
    if (!backend) return;
    let cancelled = false;
    getStartupStatus().then(
      (next) => {
        if (!cancelled) setStatus(next);
      },
      (err: unknown) => {
        if (cancelled) return;
        setReadFailed(true);
        setError({ message: t("Startup_Error_ReadFailed"), detail: errorText(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [backend, t]);

  if (!backend || (status !== null && !status.supported) || (status === null && !readFailed)) {
    return null;
  }

  const handleChange = async (enabled: boolean) => {
    setPending(true);
    setError(null);
    try {
      setStatus(await setStartupEnabled(enabled));
    } catch (err) {
      setError({ message: t("Startup_Error_SetFailed"), detail: errorText(err) });
      // Back to what the registry really says (the backend already rolled back what it could).
      try {
        setStatus(await getStartupStatus());
      } catch {
        // Keep the last known state.
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <section className={SETTINGS_CARD}>
      <h2 className="text-sm font-semibold">{t("Startup_Card_Title")}</h2>

      <div className={SETTINGS_ROWS}>
        <Field label={t("Startup_Header")} description={t("Startup_Desc")}>
          <Switch
            checked={status?.enabled ?? false}
            disabled={pending || status === null}
            onCheckedChange={(enabled) => void handleChange(enabled)}
            aria-label={t("Startup_Header")}
          />
        </Field>
      </div>

      {status?.enabled && status.disabledBySystem && (
        <p className="text-xs text-muted-foreground">{t("Startup_DisabledBySystem")}</p>
      )}

      {error && <InlineAlert error={error} onDismiss={() => setError(null)} />}
    </section>
  );
}
