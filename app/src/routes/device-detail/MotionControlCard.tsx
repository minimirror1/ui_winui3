import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pause, Play, Repeat, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

/** `DeviceDetailViewModel.FormatTime` — `time.ToString(@"hh\:mm\:ss")`. */
function formatTime(ms: number): string {
  const totalSeconds = Math.max(Math.floor(ms / 1000), 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/** Status word for the transport bar — same priority as `DeviceCard_Status_*`, but keyed only off `motionState` (no connectivity/error check here, unlike `DeviceHeader`'s big status word). */
function motionStateStatusKey(state: string | undefined): string {
  switch (state) {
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

  const currentMs = device?.motionCurrentTimeMs ?? 0;
  const totalMs = device?.motionTotalTimeMs ?? 0;
  const totalSeconds = totalMs / 1000;

  const [dragSeconds, setDragSeconds] = useState<number | null>(null);
  useEffect(() => setDragSeconds(null), [currentMs]);
  const sliderSeconds = Math.min(dragSeconds ?? currentMs / 1000, totalSeconds);

  const isPlaying = device?.motionState === "Playing";

  const handleRepeatToggle = () => {
    if (!isRepeat) {
      setIsRepeat(true);
      void repeatPlayMotion(deviceId);
    } else {
      // There is no protocol command to cancel repeat — turning it off only clears local state.
      setIsRepeat(false);
    }
  };

  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4">
      <div>
        <h2 className="text-sm font-semibold">{t("DeviceDetail_MotionControl")}</h2>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {t(motionStateStatusKey(device?.motionState))}
        </p>
      </div>

      <Button
        variant="danger"
        size="lg"
        aria-label={t("DeviceCard_Stop")}
        title={t("DeviceCard_Stop")}
        onClick={() => void stopMotion(deviceId)}
      >
        <Square size={18} aria-hidden="true" />
      </Button>

      <Button
        variant="default"
        size="lg"
        className="h-12 px-6"
        aria-label={isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
        title={isPlaying ? t("DeviceCard_Pause") : t("DeviceCard_Play")}
        onClick={() => void (isPlaying ? pauseMotion(deviceId) : playMotion(deviceId))}
      >
        {isPlaying ? <Pause size={20} aria-hidden="true" /> : <Play size={20} aria-hidden="true" />}
      </Button>

      <Button
        variant="outline"
        aria-pressed={isRepeat}
        aria-label={t("DeviceDetail_RepeatPlay")}
        title={t("DeviceDetail_RepeatPlay")}
        onClick={handleRepeatToggle}
      >
        <Repeat size={20} aria-hidden="true" />
      </Button>

      <div className="flex-1 min-w-[200px] space-y-2">
        <div className="flex justify-between text-xs text-[hsl(var(--muted-foreground))]">
          <span>{formatTime(currentMs)}</span>
          <span>{formatTime(totalMs)}</span>
        </div>
        <input
          type="range"
          aria-label={t("MotionControl_PositionLabel")}
          min={0}
          max={totalSeconds}
          step={0.1}
          value={sliderSeconds}
          onChange={(event) => setDragSeconds(Number(event.target.value))}
          onPointerUp={(event) =>
            void seekMotion(deviceId, Number((event.target as HTMLInputElement).value))
          }
          onKeyUp={(event) => {
            if (COMMIT_KEYS.has(event.key)) {
              void seekMotion(deviceId, Number(event.currentTarget.value));
            }
          }}
          className="w-full"
        />
      </div>
    </div>
  );
}
