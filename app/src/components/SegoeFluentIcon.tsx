import type { CSSProperties } from "react";

/**
 * Segoe Fluent Icons' private-use-area codepoints for the lock glyphs, matching
 * `SlideToUnlockControl.xaml.cs` `ApplyUnlockedState` and `DeviceDetailPage.xaml`'s PowerTab
 * `FontIcon`s (both use the same E72E/E73E pair). `String.fromCharCode` instead of a `"\uXXXX"`
 * literal so the codepoint stays readable in source without the font installed.
 */
export const LOCK_GLYPH = String.fromCharCode(0xe72e);
export const UNLOCK_GLYPH = String.fromCharCode(0xe73e);

/**
 * Ops action glyphs, matching `OperatingHoursSyncPage.xaml`'s `FontIcon`s. Push (`:178`) and
 * Send-one (`:580`) share E898; Compare-one (`:617`) and Compare-all (`:630`) share E8AB.
 */
export const OPS_AUTOSYNC_GLYPH = String.fromCharCode(0xe895); // :100 Autosync badge
export const OPS_LOAD_GLYPH = String.fromCharCode(0xe896); // :170 Server Load
export const OPS_PUSH_GLYPH = String.fromCharCode(0xe898); // :178 Server Push, :580 Device Send-one
export const OPS_SEND_ALL_GLYPH = String.fromCharCode(0xe8f1); // :593 Device Send-all
export const OPS_COMPARE_GLYPH = String.fromCharCode(0xe8ab); // :617/:630 Device Compare-one/all

/**
 * MotionControlCard transport glyphs, matching `DeviceDetailPage.xaml`'s Play/Stop/Pause
 * `FontIcon`s. RepeatPlay (`:282-295`) is a custom `Path`/`Viewbox`, not a `FontIcon`.
 */
export const MOTION_PLAY_GLYPH = String.fromCharCode(0xe768); // :253 Play
export const MOTION_STOP_GLYPH = String.fromCharCode(0xe71a); // :262 Stop
export const MOTION_PAUSE_GLYPH = String.fromCharCode(0xe769); // :271 Pause

/**
 * PowerTab relay glyphs, matching `DeviceDetailPage.xaml`'s `FontIcon`s.
 */
export const POWER_RELAY_GLYPH = String.fromCharCode(0xe945); // :499 Relay header
export const POWER_ERROR_GLYPH = String.fromCharCode(0xe783); // :791 Error status
export const POWER_WARNING_GLYPH = String.fromCharCode(0xe7ba); // :826 RelayWarning

/**
 * DeviceHeader Back glyph, matching `DeviceDetailPage.xaml`'s Back button `FontIcon`.
 */
export const BACK_GLYPH = String.fromCharCode(0xe72b); // :104 Back button

/**
 * MotorGrid motor-id glyph, matching `DeviceDetailPage.xaml`'s Motor id `FontIcon`.
 */
export const MOTOR_ID_GLYPH = String.fromCharCode(0xe966); // :428 Motor id

/**
 * `FontFamily="Segoe Fluent Icons"` has no redistributable web equivalent, so this only prefers
 * it: where the font is installed (Windows, some Linux setups), the glyph renders like WinUI;
 * elsewhere the private-use codepoint renders as empty/tofu rather than falling back to emoji.
 */
const GLYPH_FONT_STACK = '"Segoe Fluent Icons", "Segoe MDL2 Assets", sans-serif';

/** A bare `FontIcon` port — one glyph, styled with the Segoe Fluent-preferring font stack. */
export function SegoeFluentIcon({
  glyph,
  style,
}: {
  glyph: string;
  style?: CSSProperties;
}) {
  return <span style={{ ...style, fontFamily: GLYPH_FONT_STACK }}>{glyph}</span>;
}
