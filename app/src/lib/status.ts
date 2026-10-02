/**
 * Port of the label/visibility converters in `UI/Converters/ConnectionConverters.cs` that don't
 * return a brush (see `lib/color.ts` for those). React has no `Visibility` enum, so
 * `BoolToVisibilityConverter`/`InverseBoolToVisibilityConverter` become plain boolean helpers for
 * conditional render / `hidden`, instead of a ported enum type.
 */

/** `DeviceCardStatusToLabelConverter` — Playing/Ready/Fault strings, else `"Idle"`. */
export function deviceCardStatusLabel(status: string): string {
  switch (status) {
    case "Playing":
      return "Playing";
    case "Ready":
      return "Ready";
    case "Fault":
      return "Fault";
    default:
      return "Idle";
  }
}

/** `MotionStateToButtonLabelConverter` — Playing → `"Stop"`, else `"Play"`. */
export function motionStateButtonLabel(state: string): string {
  return state === "Playing" ? "Stop" : "Play";
}

/**
 * `MotionStateToButtonIconConverter` — Segoe MDL2 Assets code points (`` stop / ``
 * play). Exported for parity; `DeviceCard` now wires the same codepoints via
 * `MOTION_PAUSE_GLYPH`/`MOTION_PLAY_GLYPH` in `components/SegoeFluentIcon` instead of calling this.
 */
export function motionStateButtonIcon(state: string): string {
  return state === "Playing" ? "" : "";
}

/** `BoolToVisibilityConverter` — visible iff `condition` is `true`. */
export function visibleWhen(condition: boolean): boolean {
  return condition;
}

/** `InverseBoolToVisibilityConverter` — visible iff `condition` is `false`. */
export function hiddenWhen(condition: boolean): boolean {
  return !condition;
}
