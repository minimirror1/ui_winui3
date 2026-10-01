/**
 * Port of the brush-returning converters in
 * `UI/Converters/ConnectionConverters.cs` (+ its private `ThemeAwareBrushes.NeutralBrush`
 * helper). Each `SolidColorBrush` becomes a CSS custom property in `app.css` (`:root` / `.dark`,
 * same pattern as `--serial-tx`/`--serial-rx` from `lib/serialTraffic.ts`); these functions return
 * the `var(--token)` reference so call sites can plug it into `bg-[...]`, `text-[...]`,
 * `border-[...]`, or an inline style, same as the C# brush being bound to different XAML
 * properties at different call sites.
 */

const TRANSPARENT = "transparent";

/** `BoolToColorBrushConverter` — connected `#4CC980` green / disconnected `#808080` gray. */
export function boolToColorBrush(isConnected: boolean): string {
  return isConnected ? "var(--conn-connected)" : "var(--conn-disconnected)";
}

/** `MotorErrorBrushConverter` — error `#DC3545` red / else transparent. */
export function motorErrorBrush(isError: boolean): string {
  return isError ? "var(--conn-motor-error)" : TRANSPARENT;
}

/**
 * `DeviceCardStatusToBrushConverter` — Playing accent blue, Ready success green, Fault critical
 * red, else (including unknown status) `ThemeAwareBrushes.NeutralBrush`.
 */
export function deviceCardStatusBrush(status: string): string {
  switch (status) {
    case "Playing":
      return "var(--conn-accent)";
    case "Ready":
      return "var(--conn-success)";
    case "Fault":
      return "var(--conn-fault)";
    default:
      return "var(--conn-neutral)";
  }
}

/** `MotionStateToBrushConverter` — Playing|Paused → accent blue, else neutral. */
export function motionStateBrush(state: string): string {
  return state === "Playing" || state === "Paused" ? "var(--conn-accent)" : "var(--conn-neutral)";
}

/** `PowerStatusToBrushConverter` — `"ON"` (case-insensitive) → success green, else neutral. */
export function powerStatusBrush(status: string | null | undefined): string {
  return status?.toUpperCase() === "ON" ? "var(--conn-success)" : "var(--conn-neutral)";
}

/** `PowerStatusToDangerBrushConverter` — `"ON"` (case-insensitive) → red-400, else neutral. */
export function powerStatusDangerBrush(status: string | null | undefined): string {
  return status?.toUpperCase() === "ON" ? "var(--conn-danger)" : "var(--conn-neutral)";
}

/** `BoolToRelayLockBrushConverter` — unlocked (`true`) → success green, else neutral. */
export function boolToRelayLockBrush(isUnlocked: boolean): string {
  return isUnlocked ? "var(--conn-success)" : "var(--conn-neutral)";
}

/** `OpsDiffHighlightConverter` — diff row background: amber (alpha 45/255) / else transparent. */
export function opsDiffHighlight(isDiff: boolean): string {
  return isDiff ? "var(--ops-diff-highlight)" : TRANSPARENT;
}

/** `OpsCompareStatusToBrushConverter` — Match green, Diff amber, else (Error, incl. unknown) red. */
export function opsCompareStatusBrush(status: string): string {
  switch (status) {
    case "match":
      return "var(--ops-match)";
    case "diff":
      return "var(--ops-diff)";
    default:
      return "var(--ops-error)";
  }
}

/** `OpsDiffDayTextBrushConverter` — diff (`true`) → amber, else muted gray. */
export function opsDiffDayTextBrush(isDiff: boolean): string {
  return isDiff ? "var(--ops-diff)" : "var(--ops-diff-muted)";
}

/** `OpsDeviceStatusBadgeToBrushConverter` — ok green, diff amber, err red, else (idle) muted. */
export function opsDeviceStatusBadgeBrush(status: string): string {
  switch (status) {
    case "ok":
      return "var(--ops-match)";
    case "diff":
      return "var(--ops-diff)";
    case "err":
      return "var(--ops-error)";
    default:
      return "var(--ops-idle)";
  }
}
