import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { OPS_AUTOSYNC_GLYPH, SegoeFluentIcon } from "@/components/SegoeFluentIcon";
import { OPS_AUTOSYNC_COUNTDOWN_EVENT } from "@/ipc/events";

/**
 * Payload for `ops://autosync-countdown`, emitted by `ops_load_from_server`
 * (`commands/ops.rs`) on a successful load — the Rust-side mirror of
 * `CountdownStartRequested?.Invoke(this, 60)` (`OperatingHoursSyncViewModel.cs:323`). This
 * component is the frontend half: it listens for the event and, once one arrives, runs the local
 * 1s ticker that `OperatingHoursSyncPage.xaml.cs:33-55`'s `DispatcherQueueTimer` did after
 * `CountdownStartRequested`. Before the first event it renders nothing — an honest "no countdown"
 * rather than a fabricated one.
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
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ops-device-panel-border)] bg-[var(--ops-autosync-badge-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--ops-device-accent)]">
      <SegoeFluentIcon glyph={OPS_AUTOSYNC_GLYPH} style={{ fontSize: 11 }} />
      {t("OperatingHours_AutosyncCountdown", { seconds: secondsRemaining })}
    </span>
  );
}
