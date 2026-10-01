import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { OPS_AUTOSYNC_COUNTDOWN_EVENT } from "@/ipc/events";

/**
 * Documented payload for `ops://autosync-countdown` — no Rust emitter calls `app.emit()` with it
 * yet (`events.rs` declares the constant, `acc-backend::ops_autosync` never fires it; Phase 10
 * scoped the countdown badge itself out, `docs/migration-status.md` §7). This component is the
 * frontend half only: it listens for the event and, once one arrives, runs the local 1s ticker
 * that `OperatingHoursSyncPage.xaml.cs:33-55`'s `DispatcherQueueTimer` did after
 * `CountdownStartRequested`. Until a backend emitter exists it renders nothing — an honest
 * "no countdown" rather than a fabricated one.
 */
interface AutosyncCountdownPayload {
  secondsRemaining: number;
}

export function AutosyncCountdownBadge() {
  const { t } = useTranslation();
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);

  useEffect(() => {
    const unlisten = listen<AutosyncCountdownPayload>(OPS_AUTOSYNC_COUNTDOWN_EVENT, (event) => {
      setSecondsRemaining(Math.max(0, Math.trunc(event.payload.secondsRemaining)));
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);

  useEffect(() => {
    if (secondsRemaining === null) {
      return;
    }
    const id = setInterval(() => {
      setSecondsRemaining((current) => {
        if (current === null) {
          return null;
        }
        if (current <= 1) {
          clearInterval(id);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => clearInterval(id);
    // Only (re)start when the countdown goes from idle to armed — ticking itself must not
    // retrigger this effect, or the interval would be torn down and rebuilt every second.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsRemaining === null]);

  if (secondsRemaining === null) {
    return null;
  }

  return (
    <span className="inline-flex items-center rounded-full border border-[hsl(var(--border))] px-2.5 py-1 text-xs text-[hsl(var(--muted-foreground))]">
      {t("OperatingHours_AutosyncCountdown", { seconds: secondsRemaining })}
    </span>
  );
}
