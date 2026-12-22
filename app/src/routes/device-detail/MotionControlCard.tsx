import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OctagonAlert, Pause, Play, Repeat, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { timeSpanToShortString } from "@/lib/format";
import { TONE } from "@/lib/statusTone";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useDeviceStore } from "@/stores/deviceStore";

/**
 * The firmware PONG state (0x00–0x04) as `acc-core`'s `build_status_message` writes it into
 * `statusMessage` — `motionState` alone folds 0x02–0x04 into "Idle".
 */
const PONG_STATUS_KEY: Record<string, string> = {
  Stopped: "DeviceCard_Status_Stopped",
  Playing: "DeviceCard_Status_Playing",
  Initializing: "DeviceCard_Status_InitBusy",
  Ready: "DeviceCard_Status_InitDone",
  Error: "DeviceCard_Status_Error",
};

/** Status word for the transport bar: no response, then error (as on `DeviceHeader`), else the PONG state. */
function deviceStatusKey(device: DeviceDto | null | undefined): string {
  if (!device) return "DeviceCard_Status_Unknown";
  if (!device.isConnected) return "DeviceCard_Status_NoResponse";
  if (device.hasError) return "DeviceCard_Status_Error";
  // Firmware reports a paused motion as Stopped, so this never arrives today; kept harmless.
  if (device.motionState === "Paused") return "DeviceCard_Status_Paused";
  const state = device.statusMessage.replace(/ \(Virtual\)$/, "");
  return PONG_STATUS_KEY[state] ?? "DeviceCard_Status_Unknown";
}

/** Past this many seconds without an answer the age line turns red (30 itself stays muted). */
const STALE_AFTER_SECONDS = 30;

/** Keys that move a range input's thumb — the slider commits a seek on these, not on every tick. */
const COMMIT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/**
 * Port of the motion-control card, now a sticky bottom transport bar (`sticky bottom-0`, never
 * `fixed`, so the rail and title bar above it stay clickable): Stop, Play/Pause, Repeat, timeline.
 * The slider mirrors the legacy `Slider`'s `PointerCaptureLost` commit — dragging only moves the
 * thumb locally, and the committed `SeekMotionAsync` call fires on pointer-up or key-up.
 *
 * Time, total and motion state come from the live dashboard copy (`deviceStore`, kept current by
 * `device://status-changed` through `AppShell`'s `useDeviceStatusEvents` on every route, the same
 * source as `DeviceCard`), falling back to the detail page's
 * own snapshot when the grid has no entry for this id.
 */
export function MotionControlCard({
  deviceId,
  device,
}: {
  deviceId: number;
  device: DeviceDto | null;
}) {
  const { t } = useTranslation();
  const playMotion = useDeviceDetailStore((state) => state.playMotion);
  const stopMotion = useDeviceDetailStore((state) => state.stopMotion);
  const pauseMotion = useDeviceDetailStore((state) => state.pauseMotion);
  const repeatPlayMotion = useDeviceDetailStore((state) => state.repeatPlayMotion);
  const seekMotion = useDeviceDetailStore((state) => state.seekMotion);

  const [isRepeat, setIsRepeat] = useState(false);

  const live = useDeviceStore((state) => state.devices[deviceId]);
  const source = live ?? device;
  const currentMs = source?.motionCurrentTimeMs ?? 0;
  const totalMs = source?.motionTotalTimeMs ?? 0;
  const motionState = source?.motionState;
  const totalSeconds = totalMs / 1000;
  // No known length means nothing to seek within: the slider is shown but refuses input.
  const canSeek = totalMs > 0;

  const [dragSeconds, setDragSeconds] = useState<number | null>(null);
  // Status events now arrive every poll; one landing mid-drag must not snap the thumb back.
  const isPointerDown = useRef(false);
  useEffect(() => {
    if (!isPointerDown.current) setDragSeconds(null);
  }, [currentMs]);
  const sliderSeconds = canSeek ? Math.min(dragSeconds ?? currentMs / 1000, totalSeconds) : 0;

  const isPlaying = motionState === "Playing";
  const statusKey = deviceStatusKey(source);
  const isError = statusKey === "DeviceCard_Status_Error";

  // "N초 전" under the status word: seconds since this device last *answered* (failed polls do not
  // stamp `lastResponseAt`, so the count keeps climbing while it is silent). The interval restarts
  // on each new answer so the ticks line up with it.
  const lastResponseAt = useDeviceStore((state) => state.lastResponseAt[deviceId]);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (lastResponseAt === undefined) return;
    const interval = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(interval);
  }, [lastResponseAt]);
  const ageSeconds =
    lastResponseAt === undefined
      ? undefined
      : Math.max(0, Math.floor((Date.now() - lastResponseAt) / 1000));

  const handleRepeatToggle = () => {
    if (!isRepeat) {
      setIsRepeat(true);
      void repeatPlayMotion(deviceId);
    } else {
      // There is no protocol command to cancel repeat — turning it off only clears local state.
      setIsRepeat(false);
    }
  };

  // One row of equal 40×40 icon buttons: only Play/Pause is filled (the main action); Stop keeps its
  // red glyph on an outline so it stays recognisable without competing with it (ISA-101: colour is
  // for what needs attention). Times sit either side of the slider, tabular so they don't jitter.
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-border bg-card px-4 py-3 shadow-surface">
      <div className="min-w-[6rem]">
        <h2 className="text-xs font-medium text-muted-foreground">{t("DeviceDetail_DeviceStatus")}</h2>
        <p
          className="flex items-center gap-1 text-base font-semibold"
          style={isError ? { color: TONE.fault.text } : undefined}
        >
          {isError && <OctagonAlert size={14} aria-hidden="true" className="shrink-0" />}
          {t(statusKey)}
        </p>
        <p
          data-testid="status-age"
          className={`text-2xs tabular-nums ${
            ageSeconds !== undefined && ageSeconds > STALE_AFTER_SECONDS
              ? "text-[var(--danger)]"
              : "text-muted-foreground"
          }`}
        >
          {ageSeconds === undefined ? "-" : t("MotionControl_StatusAge", { seconds: ageSeconds })}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="icon-lg"
          aria-label={t("DeviceCard_Stop")}
          title={t("DeviceCard_Stop")}
          onClick={() => void stopMotion(deviceId)}
        >
          <Square size={18} fill="currentColor" className="text-[var(--danger)]" aria-hidden="true" />
        </Button>

        <Button
          variant="default"
          size="icon-lg"
          aria-label={isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
          title={isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
          onClick={() => void (isPlaying ? pauseMotion(deviceId) : playMotion(deviceId))}
        >
          {isPlaying ? <Pause size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
        </Button>

        <Button
          variant="outline"
          size="icon-lg"
          aria-pressed={isRepeat}
          aria-label={t("DeviceDetail_RepeatPlay")}
          title={t("DeviceDetail_RepeatPlay")}
          onClick={handleRepeatToggle}
          className="aria-pressed:border-primary aria-pressed:bg-primary-subtle aria-pressed:text-primary"
        >
          <Repeat size={18} aria-hidden="true" />
        </Button>
      </div>

      <div className="flex min-w-[200px] flex-1 items-center gap-3 text-sm tabular-nums text-muted-foreground">
        <span>{timeSpanToShortString(currentMs)}</span>
        <input
          type="range"
          aria-label={t("MotionControl_PositionLabel")}
          aria-disabled={!canSeek || undefined}
          title={canSeek ? undefined : t("MotionControl_SeekUnavailable")}
          min={0}
          max={canSeek ? totalSeconds : undefined}
          step={0.1}
          value={sliderSeconds}
          // An `aria-disabled` range still drags natively; refusing the press keeps the thumb put
          // (plain `disabled` would also swallow the hover title that explains why).
          onPointerDown={(event) => {
            if (!canSeek) event.preventDefault();
            isPointerDown.current = canSeek;
          }}
          onMouseDown={(event) => {
            if (!canSeek) event.preventDefault();
          }}
          onChange={(event) => {
            if (canSeek) setDragSeconds(Number(event.target.value));
          }}
          onPointerUp={(event) => {
            isPointerDown.current = false;
            if (canSeek) void seekMotion(deviceId, Number((event.target as HTMLInputElement).value));
          }}
          onPointerCancel={() => {
            isPointerDown.current = false;
          }}
          onKeyDown={(event) => {
            if (!canSeek && COMMIT_KEYS.has(event.key)) event.preventDefault();
          }}
          onKeyUp={(event) => {
            if (canSeek && COMMIT_KEYS.has(event.key)) {
              void seekMotion(deviceId, Number(event.currentTarget.value));
            }
          }}
          className="min-w-0 flex-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        />
        <span>{timeSpanToShortString(totalMs)}</span>
      </div>
    </div>
  );
}
