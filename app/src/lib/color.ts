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

/** `BoolToColorBrushConverter` — connected `#4CC980` green / disconnected `--status-offline` gray (WinUI `#808080`, darker/lighter per theme in `app.css` for contrast). */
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

/**
 * `RelayControlSecondaryTextBrush` / `RelayControlUnlockedTextBrush` (page-local ThemeResources,
 * `DeviceDetailPage.xaml:649-656`) — lock icon foreground: locked → secondary gray, unlocked →
 * unlocked green. Distinct from `boolToRelayLockBrush`'s `--conn-success`/`--conn-neutral`, which
 * stays on the icon's border.
 */
export function relayLockIconBrush(isUnlocked: boolean): string {
  return isUnlocked ? "var(--relay-unlocked-text)" : "var(--relay-secondary-text)";
}

/**
 * `RelayControlPrimaryTextBrush` / `RelayControlUnlockedTextBrush` (page-local ThemeResources,
 * `DeviceDetailPage.xaml:661-667`) — lock title foreground: locked → primary text, unlocked →
 * unlocked green.
 */
export function relayLockTitleBrush(isUnlocked: boolean): string {
  return isUnlocked ? "var(--relay-unlocked-text)" : "var(--relay-primary-text)";
}

/**
 * `SystemFillColorSuccessBrush` / `SystemFillColorCriticalBrush` (Fluent, `DeviceDetailPage.xaml:
 * 787-790`) — error-status ellipse fill: no error → success (reuses `--conn-success-fg` from
 * Phase 34's MotorGrid OK badge), error → critical red.
 */
export function deviceErrorEllipseBrush(hasError: boolean): string {
  return hasError ? "var(--conn-critical)" : "var(--conn-success-fg)";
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

/**
 * Label color for `opsDeviceStatusBadgeBrush`'s fill. Not a WinUI converter (that badge had white
 * text, 1.7:1 on green/amber): black on the solid ok/diff/err fills, the theme's foreground on the
 * translucent idle one, so each clears 4.5:1 in both themes.
 */
export function opsDeviceStatusBadgeTextBrush(status: string): string {
  switch (status) {
    case "ok":
    case "diff":
    case "err":
      return "var(--ops-status-badge-fg)";
    default:
      return "hsl(var(--foreground))";
  }
}
