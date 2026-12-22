import { useEffect, useId, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { AlertTriangle, Lock, OctagonAlert, Pause, Play, Square, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { intToPaddedId, timeSpanToShortString } from "@/lib/format";
import { pingSuccessRate } from "@/lib/pingStats";
import { TONE, deviceTone } from "@/lib/statusTone";
import { deviceMotionCtrl } from "@/ipc/device";
import { announce } from "@/shell/announcer";
import { isDashboardLocked, useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import type { DeviceDto } from "@/ipc/DeviceDto";

/** The one large status word: no-response wins over error, which wins over the motion state. */
function statusWordKey(device: DeviceDto): string {
  if (device.isConnected === false) {
    return "DeviceCard_Status_NoResponse";
  }
  if (device.hasError) {
    return "DeviceCard_Status_Error";
  }
  switch (device.motionState) {
    case "Playing":
      return "DeviceCard_Status_Playing";
    case "Paused":
      return "DeviceCard_Status_Paused";
    case "Stopped":
      return "DeviceCard_Status_Stopped";
    default:
      return "DeviceCard_Status_Unknown";
  }
}

/** Arrow/Home/End on a focused card root → index of the card to focus (clamped, no wrap-around). */
const CARD_MOVES: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (i) => i + 1,
  ArrowDown: (i) => i + 1,
  ArrowLeft: (i) => i - 1,
  ArrowUp: (i) => i - 1,
  Home: () => 0,
  End: (_i, count) => count - 1,
};

/**
 * Dashboard tile: a focusable `<article role="group" tabIndex={0} data-device-card>` named
 * "name (id) — status" (the `data-device-card` attribute is load-bearing for
 * `shell/useSpacePlayPause.ts`'s `closest("[data-device-card]")` lookup). Keyboard on the focused
 * root only (events from the inner link/buttons keep their native keys): Space = play/pause (the
 * global hook), Enter = device detail, arrows/Home/End = move focus between `[data-device-card]`
 * roots in DOM order — plain roving over the flat card list, deliberately not an ARIA grid, so
 * Up/Down equal Left/Right whatever the column count. A status-word change while the root holds
 * focus (e.g. after Space) is read out by a polite `role="status"` line — no toast per keypress.
 * Clicks anywhere on the card delegate to the device detail route via `handleCardClick` (guarded
 * so Play/Pause/Stop and text selection don't navigate). Play/Pause
 * and Stop are separate buttons sharing one `pending` guard (`deviceStore.withMotionPending`, also
 * used by the Space shortcut). Both are locked until the header's `DashboardLockButton` is pressed:
 * `aria-disabled`, never native `disabled`, so the tooltip shows and an auto-relock does not drop
 * focus. Pausing fires the same MOTION_CTRL
 * Pause path `useSpacePlayPause` uses, re-merging the returned DTO via `applyDeviceStatus`. Power
 * is a plain ON/OFF text badge — WinUI's Com/Relay/Play indicator dots and the nested Details
 * button are gone.
 */
export function DeviceCard({ device }: { device: DeviceDto }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const playMotion = useDeviceStore((state) => state.playMotion);
  const stopMotion = useDeviceStore((state) => state.stopMotion);
  // Annotated: `lastSeenAt` is a `Record<number, number>` and the project does not enable
  // `noUncheckedIndexedAccess`, so the index access alone would type as a non-optional `number`.
  const lastSeenAt: number | undefined = useDeviceStore((state) => state.lastSeenAt[device.id]);
  const pending = useDeviceStore((state) => state.motionPending[device.id] === true);
  const withMotionPending = useDeviceStore((state) => state.withMotionPending);
  const locked = useDashboardLockStore((state) => state.locked);
  const lockHintId = useId();
  const [, setTick] = useState(0);
  // Which transport button started the in-flight command (it shows the spinner, the other is disabled), and the
  // last one that finished, for the brief check (t19-c16b). A pending started elsewhere (Space) shows on Play.
  const [activeButton, setActiveButton] = useState<"play" | "stop">("play");
  const [lastDone, setLastDone] = useState<{ button: "play" | "stop"; at: number } | null>(null);
  const showDone = useTransientSuccess(lastDone);

  const displayName = useDeviceDisplayName(device.id, device.name);
  const isDisconnected = device.isConnected === false;
  const isPlaying = device.motionState === "Playing";
  const isPaused = device.motionState === "Paused";
  // ISA-101 calm colours (`lib/statusTone.ts`): Ready has no stripe, only abnormal states are saturated.
  const tone = deviceTone(device);
  const colors = TONE[tone];
  const statusKey = statusWordKey(device);

  // Announce a status change only while the card root itself is focused (Space just toggled it, or
  // the user is resting on it); a change with focus elsewhere clears the line silently.
  const [rootFocused, setRootFocused] = useState(false);
  const [announcement, setAnnouncement] = useState({ key: statusKey, text: "" });
  if (announcement.key !== statusKey) {
    setAnnouncement({ key: statusKey, text: rootFocused ? t(statusKey) : "" });
  }

  // Re-render once a second so "마지막 응답 n초 전" keeps counting up — only while there is
  // something to count (disconnected, and at least one status event has landed for this id) so a
  // never-seen or reconnected card does not keep a timer alive.
  useEffect(() => {
    if (!isDisconnected || lastSeenAt === undefined) {
      return;
    }
    const interval = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(interval);
  }, [isDisconnected, lastSeenAt]);

  const runMotion = (button: "play" | "stop", command: () => Promise<unknown>) => {
    if (isDashboardLocked()) {
      useDashboardLockStore.getState().requestAttention();
      announce(t("DeviceCard_LockedHint"));
      return;
    }
    if (pending) {
      return;
    }
    setActiveButton(button);
    void withMotionPending(device.id, command).then(
      () => setLastDone({ button, at: Date.now() }),
      () => {
        // `ipc/invoke.ts` already toasted this — the next status poll reconciles reality.
      },
    );
  };

  const handlePlayPause = () =>
    runMotion("play", async () => {
      if (isPlaying) {
        const dto = await deviceMotionCtrl(device.id, "Pause");
        if (dto) useDeviceStore.getState().applyDeviceStatus(dto);
      } else {
        await playMotion(device.id);
      }
    });

  const handleStop = () => runMotion("stop", () => stopMotion(device.id));

  const playPending = pending && activeButton === "play";
  const stopPending = pending && activeButton === "stop";
  const lockedProps = locked
    ? { "aria-disabled": true, "aria-describedby": lockHintId, title: t("DeviceCard_LockedHint") }
    : undefined;

  // Status-poll figures: the run of misses once it reached the disconnect threshold, and the rate.
  const showMisses = device.consecutivePingMisses >= device.pingMissThreshold;
  const pingRate = pingSuccessRate(device.pingOk, device.pingTotal);

  const secondsAgo =
    lastSeenAt === undefined ? undefined : Math.max(0, Math.round((Date.now() - lastSeenAt) / 1000));

  const handleCardClick = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest("a, button, input, select, textarea, [role='button']")) {
      return;
    }
    if (window.getSelection()?.toString()) {
      return;
    }
    navigate(`/devices/${device.id}`);
  };

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      navigate(`/devices/${device.id}`);
      return;
    }
    const move = CARD_MOVES[event.key];
    if (!move) {
      return;
    }
    event.preventDefault();
    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-device-card]"));
    const next = move(cards.indexOf(event.currentTarget), cards.length);
    cards[Math.min(Math.max(next, 0), cards.length - 1)]?.focus();
  };

  return (
    <article
      data-device-card={device.id}
      data-tone={tone}
      role="group"
      tabIndex={0}
      aria-label={t("DeviceCard_AriaLabel", {
        name: displayName,
        id: intToPaddedId(device.id),
        status: t(statusKey),
      })}
      aria-keyshortcuts="Space Enter"
      onClick={handleCardClick}
      onKeyDown={handleCardKeyDown}
      onFocus={(event) => setRootFocused(event.target === event.currentTarget)}
      onBlur={() => setRootFocused(false)}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-3 overflow-hidden rounded-lg border py-3 pl-4 pr-3",
        // Raised on the canvas; hover lifts it and darkens the edge (the edge carries it in dark, where
        // shadows barely read). The shadow utility replaces the global focus halo's box-shadow, so focus
        // shows the bare --ring outline over the canvas gap (`test/theme-contrast.test.ts`).
        "border-border bg-card shadow-surface transition-[box-shadow,border-color]",
        "hover:border-border-strong hover:shadow-surface-hover",
        // De-emphasized without `opacity-*`, which would fade the muted text below 4.5:1.
        isDisconnected && "border-dashed",
      )}
    >
      <span
        data-testid="device-card-stripe"
        className="absolute inset-y-0 left-0 w-[5px]"
        // Paused keeps the active hue but dashes the stripe, so it does not read as Playing.
        style={
          tone === "active" && isPaused
            ? { backgroundImage: `repeating-linear-gradient(to bottom, ${colors.stripe} 0 6px, transparent 6px 10px)` }
            : { backgroundColor: colors.stripe }
        }
        aria-hidden="true"
      />

      <div className="flex items-start justify-between gap-2">
        <Link to={`/devices/${device.id}`} className="min-w-0" title={t("DeviceCard_OpenDetail")}>
          <p className="truncate text-xs text-muted-foreground group-hover:underline">
            {displayName}
          </p>
          <p
            className={cn(
              "flex items-center gap-1.5 text-lg font-semibold leading-tight",
              isDisconnected && "text-muted-foreground",
            )}
            style={tone === "fault" ? { color: colors.text } : undefined}
          >
            {tone === "offline" && <WifiOff size={16} aria-hidden="true" className="shrink-0" />}
            {tone === "fault" && <OctagonAlert size={16} aria-hidden="true" className="shrink-0" />}
            {tone === "active" &&
              (isPaused ? (
                <Pause size={16} aria-hidden="true" className="shrink-0" style={{ color: colors.fill }} />
              ) : (
                <Play size={16} aria-hidden="true" className="shrink-0" style={{ color: colors.fill }} />
              ))}
            {t(statusKey)}
          </p>
        </Link>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-light text-muted-foreground">
          {intToPaddedId(device.id)}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between text-2xs text-muted-foreground">
          <span>{timeSpanToShortString(device.motionCurrentTimeMs)}</span>
          <span>{timeSpanToShortString(device.motionTotalTimeMs)}</span>
        </div>
        <Progress size="xs" value={Math.round(device.motionProgress * 100)} color={colors.fill} />
        {device.motionDataCount === 0 && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--conn-caution-fg)]">
            <AlertTriangle size={14} aria-hidden="true" />
            {t("DeviceCard_NoFile")}
          </div>
        )}
        {isDisconnected && secondsAgo !== undefined && (
          <p className="text-xs text-muted-foreground">
            {t("DeviceCard_LastSeen", { seconds: secondsAgo })}
          </p>
        )}
        {(showMisses || pingRate !== null) && (
          <div className="flex items-center justify-between gap-2 text-2xs">
            {showMisses && (
              <span className="rounded-full border border-[var(--conn-caution-fg)] px-2 py-0.5 text-[var(--conn-caution-fg)]">
                {t("DeviceCard_PingMissed", { count: device.consecutivePingMisses })}
              </span>
            )}
            {pingRate !== null && (
              <span className="ml-auto tabular-nums text-muted-foreground">
                {t("DeviceCard_PingRate", { rate: pingRate })}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {locked && (
            <>
              <Lock size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
              <span id={lockHintId} className="sr-only">
                {t("DeviceCard_LockedHint")}
              </span>
            </>
          )}
          <Button
            size="sm"
            title={t("DeviceCard_PlayPauseShortcutHint")}
            icon={isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            pending={playPending}
            succeeded={showDone && lastDone?.button === "play"}
            disabled={!locked && stopPending}
            onClick={handlePlayPause}
            // A still-pending button keeps its own busy colours.
            className={cn(
              locked &&
                !playPending &&
                "aria-disabled:cursor-not-allowed aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:hover:opacity-100",
            )}
            {...lockedProps}
          >
            {isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
          </Button>
          {/* Stopping is normal operation, not an alarm: outline. Only the global stop-all stays red. */}
          <Button
            size="sm"
            variant="outline"
            icon={<Square size={12} aria-hidden="true" />}
            pending={stopPending}
            succeeded={showDone && lastDone?.button === "stop"}
            disabled={!locked && playPending}
            onClick={handleStop}
            className={cn(
              locked && !stopPending && "aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground",
            )}
            {...lockedProps}
          >
            {t("DeviceCard_Stop")}
          </Button>
        </div>
        <span
          aria-hidden="true"
          className="ml-auto text-2xs text-muted-foreground group-hover:text-foreground"
        >
          {t("DeviceCard_DetailHint")}
        </span>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">
          {device.powerStatus?.toUpperCase() === "ON" ? t("DeviceCard_PowerOn") : t("DeviceCard_PowerOff")}
        </span>
      </div>
      <span role="status" className="sr-only">
        {announcement.text}
      </span>
    </article>
  );
}
