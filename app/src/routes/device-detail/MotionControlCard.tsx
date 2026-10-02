import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import {
  MOTION_PAUSE_GLYPH,
  MOTION_PLAY_GLYPH,
  MOTION_STOP_GLYPH,
  SegoeFluentIcon,
} from "@/components/SegoeFluentIcon";

/** `DeviceDetailViewModel.FormatTime` — `time.ToString(@"hh\:mm\:ss")`. */
function formatTime(ms: number): string {
  const totalSeconds = Math.max(Math.floor(ms / 1000), 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

const ICON_BUTTON =
  "inline-flex items-center justify-center rounded-full border border-[hsl(var(--border))] p-3 hover:bg-[hsl(var(--muted))]";

/** `DeviceDetailPage.xaml:280-292` — `RepeatPlayGeneratedIcon` 3-Path Viewbox, ported 1:1. */
function RepeatPlayIcon() {
  return (
    <svg viewBox="0 0 22 22" width={20} height={20} aria-hidden="true" fill="currentColor">
      <path d="M3.6,8.5 C5.5,3.9 10.7,1.7 15.1,3.4 C17.5,4.3 19.2,6 20.2,8.1 L22,7.3 L20.2,13.2 L14.8,10.2 L16.7,9.4 C16,8 14.9,6.9 13.3,6.3 C10.1,5.1 6.3,6 3.6,8.5 Z" />
      <path d="M18.4,13.5 C16.5,18.1 11.3,20.3 6.9,18.6 C4.5,17.7 2.8,16 1.8,13.9 L0,14.7 L1.8,8.8 L7.2,11.8 L5.3,12.6 C6,14 7.1,15.1 8.7,15.7 C11.9,16.9 15.7,16 18.4,13.5 Z" />
      <path d="M8,5.6 L16,11 L8,16.4 Z" />
    </svg>
  );
}

/**
 * Port of the motion-control card: timeline slider + Play/Stop/Pause/RepeatPlay
 * (`DeviceDetailPage.xaml:198-295`). The slider mirrors the legacy `Slider`'s `PointerCaptureLost`
 * commit — dragging only updates the thumb locally; releasing fires `SeekMotionAsync`.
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

  const currentMs = device?.motionCurrentTimeMs ?? 0;
  const totalMs = device?.motionTotalTimeMs ?? 0;
  const totalSeconds = totalMs / 1000;

  const [dragSeconds, setDragSeconds] = useState<number | null>(null);
  useEffect(() => setDragSeconds(null), [currentMs]);
  const sliderSeconds = Math.min(dragSeconds ?? currentMs / 1000, totalSeconds);

  return (
    <div className="space-y-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div>
        <h2 className="text-base font-semibold">{t("DeviceDetail_MotionControl")}</h2>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{device?.motionState ?? "Idle"}</p>
      </div>

      <div className="space-y-2">
        <div className="flex justify-between text-xs text-[hsl(var(--muted-foreground))]">
          <span>{formatTime(currentMs)}</span>
          <span>{formatTime(totalMs)}</span>
        </div>
        <input
          type="range"
          aria-label="Motion position"
          min={0}
          max={totalSeconds}
          step={0.1}
          value={sliderSeconds}
          onChange={(event) => setDragSeconds(Number(event.target.value))}
          onPointerUp={(event) =>
            void seekMotion(deviceId, Number((event.target as HTMLInputElement).value))
          }
          className="w-full"
        />
      </div>

      <div className="flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => void stopMotion(deviceId)}
          aria-label="Stop"
          title="Stop"
          className={ICON_BUTTON}
        >
          <SegoeFluentIcon glyph={MOTION_STOP_GLYPH} style={{ fontSize: 16 }} />
        </button>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => void playMotion(deviceId)}
            aria-label="Play"
            title="Play"
            className="inline-flex items-center justify-center rounded-full bg-[hsl(var(--primary))] p-4 text-[hsl(var(--primary-foreground))] hover:opacity-90"
          >
            <SegoeFluentIcon glyph={MOTION_PLAY_GLYPH} style={{ fontSize: 20 }} />
          </button>
          <button
            type="button"
            onClick={() => void repeatPlayMotion(deviceId)}
            aria-label="Repeat Play"
            title="Repeat Play"
            className={ICON_BUTTON}
          >
            <RepeatPlayIcon />
          </button>
        </div>
        <button
          type="button"
          onClick={() => void pauseMotion(deviceId)}
          aria-label="Pause"
          title="Pause"
          className={ICON_BUTTON}
        >
          <SegoeFluentIcon glyph={MOTION_PAUSE_GLYPH} style={{ fontSize: 16 }} />
        </button>
      </div>
    </div>
  );
}
