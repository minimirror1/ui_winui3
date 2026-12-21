import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Lock, LockOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import i18n from "@/i18n";
import { cn } from "@/lib/cn";
import { announce } from "@/shell/announcer";
import { DASHBOARD_UNLOCK_SECONDS, useDashboardLockStore } from "@/stores/dashboardLockStore";

/** Matches `.dashboard-lock-attention` in `app.css` (700 ms × 2). */
export const LOCK_ATTENTION_MS = 1400;

/**
 * Dashboard header toggle that unlocks the cards' Play/Pause/Stop for `DASHBOARD_UNLOCK_SECONDS`.
 * The name never changes with the state (`aria-pressed` carries it) and the countdown is
 * `aria-hidden`, so a screen reader hears only the lock/unlock transitions, not every second.
 */
export function DashboardLockButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const locked = useDashboardLockStore((state) => state.locked);
  const secondsRemaining = useDashboardLockStore((state) => state.secondsRemaining);
  const [attention, setAttention] = useState(false);

  // The store derives everything from the deadline, so a throttled interval cannot stretch the window.
  useEffect(() => {
    if (locked) {
      return;
    }
    const id = setInterval(() => useDashboardLockStore.getState().tick(), 1000);
    return () => clearInterval(id);
  }, [locked]);

  // Leaving the dashboard locks at once (like `PowerTab`'s relay). It locks while still subscribed,
  // so that relock is announced the same way as a manual or timed one.
  useEffect(() => {
    const unsubscribe = useDashboardLockStore.subscribe((state, previous) => {
      if (state.attentionSeq !== previous.attentionSeq) {
        setAttention(true);
      }
      if (state.locked !== previous.locked) {
        announce(
          state.locked
            ? i18n.t("Dashboard_Lock_Announce_Locked")
            : i18n.t("Dashboard_Lock_Announce_Unlocked", { seconds: DASHBOARD_UNLOCK_SECONDS }),
        );
      }
    });
    return () => {
      useDashboardLockStore.getState().lock(true);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!attention) {
      return;
    }
    const id = setTimeout(() => setAttention(false), LOCK_ATTENTION_MS);
    return () => clearTimeout(id);
  }, [attention]);

  const toggle = () => {
    const store = useDashboardLockStore.getState();
    if (store.locked) store.unlock();
    else store.lock();
  };

  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={!locked}
      aria-label={t("Dashboard_Lock_AriaLabel")}
      title={
        locked
          ? t("Dashboard_Lock_Title_Locked", { seconds: DASHBOARD_UNLOCK_SECONDS })
          : t("Dashboard_Lock_Title_Unlocked", { seconds: secondsRemaining })
      }
      icon={locked ? <Lock size={14} aria-hidden="true" /> : <LockOpen size={14} aria-hidden="true" />}
      onClick={toggle}
      className={cn(
        "aria-pressed:border-primary aria-pressed:bg-primary-subtle aria-pressed:text-primary",
        attention && "dashboard-lock-attention",
        className,
      )}
    >
      {t("Dashboard_Lock_Unlock")}
      {!locked && (
        <span aria-hidden="true" className="tabular-nums">
          · {t("Dashboard_Lock_Countdown", { seconds: secondsRemaining })}
        </span>
      )}
    </Button>
  );
}
