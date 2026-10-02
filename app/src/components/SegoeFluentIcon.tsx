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
