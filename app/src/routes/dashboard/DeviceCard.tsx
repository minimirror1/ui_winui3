import { useEffect, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { AlertTriangle, Loader2, Pause, Play, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { deviceCardStatusBrush } from "@/lib/color";
import { displayDeviceName } from "@/lib/deviceName";
import { intToPaddedId, timeSpanToShortString } from "@/lib/format";
import { deviceMotionCtrl } from "@/ipc/device";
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

/**
 * Dashboard tile: a plain `<article data-device-card>` (the `data-device-card` attribute is
 * load-bearing for `shell/useSpacePlayPause.ts`'s `closest("[data-device-card]")` lookup — the
 * root itself carries no `role`/`tabIndex`). The whole card delegates clicks to the device detail
 * route via `handleCardClick` (guarded so Play/Pause/Stop and text selection don't navigate); the
 * name/status `<Link>` stays the keyboard entry point (first Tab stop, Enter navigates). Play/Pause
 * and Stop are separate buttons sharing one `pending` guard. Pausing fires the same MOTION_CTRL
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
  const [pending, setPending] = useState(false);
  const [, setTick] = useState(0);

  const isDisconnected = device.isConnected === false;
  const isPlaying = device.motionState === "Playing";
  const statusColor = deviceCardStatusBrush(device.cardStatus);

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

  const handlePlayPause = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      if (isPlaying) {
        const dto = await deviceMotionCtrl(device.id, "Pause");
        if (dto) useDeviceStore.getState().applyDeviceStatus(dto);
      } else {
        await playMotion(device.id);
      }
    } catch {
      // `ipc/invoke.ts` already toasted this — the next status poll reconciles reality.
    } finally {
      setPending(false);
    }
  };

  const handleStop = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      await stopMotion(device.id);
    } finally {
      setPending(false);
    }
  };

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

  return (
    <article
      data-device-card={device.id}
      onClick={handleCardClick}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-3 overflow-hidden rounded-lg border py-3 pl-4 pr-3",
        "border-[hsl(var(--border))] bg-[hsl(var(--card))]",
        // De-emphasized without `opacity-*`, which would fade the muted text below 4.5:1.
        isDisconnected && "border-dashed",
      )}
    >
      <span
        className="absolute inset-y-0 left-0 w-[5px]"
        style={{ backgroundColor: statusColor }}
        aria-hidden="true"
      />

      <div className="flex items-start justify-between gap-2">
        <Link to={`/devices/${device.id}`} className="min-w-0" title={t("DeviceCard_OpenDetail")}>
          <p className="truncate text-xs text-[hsl(var(--muted-foreground))] group-hover:underline">
            {displayDeviceName(device.name, device.id, t)}
          </p>
          <p
            className={cn(
              "text-lg font-semibold leading-tight",
              isDisconnected && "flex items-center gap-1.5 text-[hsl(var(--muted-foreground))]",
            )}
          >
            {isDisconnected && <WifiOff size={16} aria-hidden="true" className="shrink-0" />}
            {t(statusWordKey(device))}
          </p>
        </Link>
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-light text-[hsl(var(--muted-foreground))]">
          {intToPaddedId(device.id)}
        </span>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-[hsl(var(--muted-foreground))]">
          <span>{timeSpanToShortString(device.motionCurrentTimeMs)}</span>
          <span>{timeSpanToShortString(device.motionTotalTimeMs)}</span>
        </div>
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-[hsl(var(--muted))]">
          <div
            className="h-full"
            style={{
              width: `${Math.round(device.motionProgress * 100)}%`,
              backgroundColor: statusColor,
            }}
          />
        </div>
        {device.motionDataCount === 0 && (
          <div className="flex items-center gap-1.5 text-xs text-[var(--conn-caution-fg)]">
            <AlertTriangle size={14} aria-hidden="true" />
            {t("DeviceCard_NoFile")}
          </div>
        )}
        {isDisconnected && secondsAgo !== undefined && (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {t("DeviceCard_LastSeen", { seconds: secondsAgo })}
          </p>
        )}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            className="gap-1.5"
            aria-keyshortcuts="Space"
            title={t("DeviceCard_PlayPauseShortcutHint")}
            disabled={pending}
            onClick={() => void handlePlayPause()}
          >
            {pending ? (
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            ) : isPlaying ? (
              <Pause size={14} aria-hidden="true" />
            ) : (
              <Play size={14} aria-hidden="true" />
            )}
            {isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
          </Button>
          <Button
            size="sm"
            className="gap-1.5"
            variant={isPlaying ? "danger" : "outline"}
            disabled={pending}
            onClick={() => void handleStop()}
          >
            {pending && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            {t("DeviceCard_Stop")}
          </Button>
        </div>
        <span
          aria-hidden="true"
          className="ml-auto text-[11px] text-[hsl(var(--muted-foreground))] group-hover:text-[hsl(var(--foreground))]"
        >
          {t("DeviceCard_DetailHint")}
        </span>
        <span className="shrink-0 rounded-full border border-[hsl(var(--border))] px-2 py-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
          {device.powerStatus?.toUpperCase() === "ON" ? t("DeviceCard_PowerOn") : t("DeviceCard_PowerOff")}
        </span>
      </div>
    </article>
  );
}
