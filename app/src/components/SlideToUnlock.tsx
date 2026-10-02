import { useEffect, useRef, useState } from "react";
import { LOCK_GLYPH, SegoeFluentIcon, UNLOCK_GLYPH } from "@/components/SegoeFluentIcon";
import { cn } from "@/lib/cn";

/** `Canvas.Left="4"` — the thumb's resting offset, and the track's inset on both ends. */
const THUMB_START_X = 4;
/** The thumb's `Width`/`Height`. */
const THUMB_SIZE = 48;
/**
 * `currentX >= _maxThumbX - 6` — how close to the end a release still counts as an unlock.
 *
 * **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3): this is the whole reason a stray
 * click cannot switch a relay. Loosening it (or dropping the snap-back below) turns the control
 * back into a button.
 */
const UNLOCK_THRESHOLD_PX = 6;
/** `HintText.Opacity = 1.0 - pct * 0.85` — the hint fades out as the thumb travels. */
const HINT_FADE = 0.85;

interface DragState {
  /** `_dragStartX` — pointer X when the drag began. */
  pointerStartX: number;
  /** `_thumbStartX`. */
  thumbStartX: number;
  /** `_maxThumbX = width - 48 - 4`, measured when the drag begins. */
  maxThumbX: number;
  /** The thumb's current X. Kept here too so the release handler never reads a stale render. */
  x: number;
}

/**
 * Port of `UI/Controls/SlideToUnlockControl.xaml` + `.xaml.cs` — the drag gesture that unlocks
 * the power relay.
 *
 * Faithful to the original's three behaviours, which exist so a mis-click cannot cut a device's
 * power (`docs/architecture.md` §10-4):
 *
 * 1. the release only unlocks within [`UNLOCK_THRESHOLD_PX`] of the track's end,
 * 2. a release short of that snaps the thumb back to the start,
 * 3. losing pointer capture mid-drag (`PointerCaptureLost`) resets just the same.
 *
 * Deliberately pointer-only, like the original: there is no keyboard or click shortcut, because
 * a single keypress unlock would defeat the gesture's purpose.
 *
 * The one addition is the degenerate-geometry guard. WinUI clamped `_maxThumbX` to at least 4,
 * so in a zero-width track every release landed within 6px of the end and unlocked instantly;
 * here a track with less than [`UNLOCK_THRESHOLD_PX`] of travel cannot unlock at all.
 */
export function SlideToUnlock({
  isUnlocked,
  onUnlock,
  lockedHint,
  unlockedHint,
  className,
}: {
  /** `IsUnlocked` — owned by the caller; this control never flips it itself. */
  isUnlocked: boolean;
  /** The `Unlocked` event. Fires once per completed drag. */
  onUnlock: () => void;
  /** `HintText.Text` while locked. */
  lockedHint: string;
  /** `HintText.Text` once unlocked. */
  unlockedHint: string;
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [thumbX, setThumbX] = useState(THUMB_START_X);
  /** 0–1 of the way along the track; drives the hint's opacity only. */
  const [progress, setProgress] = useState(0);

  // `ApplyUnlockedState(false)` — a re-lock (auto-lock, device change) puts the thumb back.
  useEffect(() => {
    if (!isUnlocked) {
      dragRef.current = null;
      setThumbX(THUMB_START_X);
      setProgress(0);
    }
  }, [isUnlocked]);

  const reset = () => {
    dragRef.current = null;
    setThumbX(THUMB_START_X);
    setProgress(0);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isUnlocked) {
      return;
    }
    const width = trackRef.current?.getBoundingClientRect().width ?? 0;
    dragRef.current = {
      pointerStartX: event.clientX,
      thumbStartX: thumbX,
      maxThumbX: width - THUMB_SIZE - THUMB_START_X,
      x: thumbX,
    };
    // jsdom has no pointer capture; the real webview does, and that is what makes the gesture
    // survive the pointer leaving the thumb.
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const travel = Math.max(drag.maxThumbX - THUMB_START_X, 0);
    const delta = event.clientX - drag.pointerStartX;
    const next = Math.min(
      Math.max(drag.thumbStartX + delta, THUMB_START_X),
      THUMB_START_X + travel,
    );
    drag.x = next;
    setThumbX(next);
    setProgress(travel > 0 ? (next - THUMB_START_X) / travel : 0);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);

    const hasTravel = drag.maxThumbX - THUMB_START_X > UNLOCK_THRESHOLD_PX;
    if (hasTravel && drag.x >= drag.maxThumbX - UNLOCK_THRESHOLD_PX) {
      onUnlock();
    }
    // 임계값에 닿았든 미달이든 썸은 시작점으로 돌아간다 — 끝에 머무는 것은 `isUnlocked` 가
    // 참일 때뿐이다(렌더에서 끝에 고정). WinUI 는 해제 직후 썸을 끝에 세워 뒀는데, 그 상태에서
    // `IsUnlocked` 가 참이 되지 않으면(여기서는 백엔드가 해제를 거부한 경우) 끝에 선 썸을 그냥
    // 한 번 눌러 떼는 것만으로 임계값을 통과한다 — 드래그 없이 해제가 되는 셈이다.
    reset();
  };

  // `Thumb_PointerCaptureLost` — the window losing focus mid-drag must not leave a thumb parked
  // near the end, one stray release away from unlocking.
  const handleLostPointerCapture = () => {
    if (dragRef.current) {
      reset();
    }
  };

  return (
    <div
      ref={trackRef}
      className={cn("relative h-14 overflow-hidden rounded-full border transition-colors", className)}
      style={{
        backgroundColor: isUnlocked ? "var(--slide-unlock-track-bg)" : "var(--slide-lock-track-bg)",
        borderColor: isUnlocked ? "var(--slide-unlock-track-border)" : "var(--slide-lock-track-border)",
      }}
    >
      {/* `ShimmerHost` — the 2.4s sweep, shown only while locked. */}
      {!isUnlocked && (
        <div
          aria-hidden="true"
          className="slide-unlock-shimmer pointer-events-none absolute inset-y-0 left-0 w-40 bg-gradient-to-r from-transparent via-[var(--slide-lock-shimmer)] to-transparent"
        />
      )}

      <span
        aria-live="polite"
        className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px]"
        style={{ opacity: isUnlocked ? 1 : 1 - progress * HINT_FADE }}
      >
        <span
          style={{ color: isUnlocked ? "var(--slide-unlock-hint)" : "var(--slide-lock-hint)" }}
        >
          {isUnlocked ? unlockedHint : lockedHint}
        </span>
      </span>

      <div
        role="slider"
        aria-label={isUnlocked ? unlockedHint : lockedHint}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isUnlocked ? 100 : Math.round(progress * 100)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onLostPointerCapture={handleLostPointerCapture}
        className={cn(
          "absolute top-1 flex h-12 w-12 touch-none items-center justify-center rounded-full text-base",
          !isUnlocked && "cursor-grab active:cursor-grabbing",
        )}
        style={{
          backgroundColor: "var(--slide-lock-thumb-bg)",
          color: "var(--slide-lock-thumb-fg)",
          left: isUnlocked ? `calc(100% - ${THUMB_SIZE + THUMB_START_X}px)` : `${thumbX}px`,
        }}
      >
        {/* `ThumbIcon` — Segoe Fluent's lock (E72E) / unlock (E73E) glyphs. */}
        <SegoeFluentIcon glyph={isUnlocked ? UNLOCK_GLYPH : LOCK_GLYPH} />
      </div>
    </div>
  );
}
