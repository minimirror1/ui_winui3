/**
 * `double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out _)` — a strict,
 * locale-independent decimal parse for the new-store form's latitude/longitude fields.
 *
 * Plain `Number()`/`parseFloat()` already always treat `.` as the decimal point in JS (unlike
 * C#'s culture-aware `double.Parse`, which reads `,` as the decimal point under e.g. `de-DE`),
 * so there is no comma-locale bug to work around here. What they *don't* give us is
 * `NumberStyles.Float`'s strictness: `Number("")` is `0` (a blank field would pass as valid) and
 * `parseFloat("12abc")` is `12` (trailing garbage is silently dropped). This validates the whole
 * trimmed string against the shape WinUI's parse accepts before handing it to `Number`.
 */
const INVARIANT_FLOAT = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export function parseInvariantFloat(text: string): number | null {
  const trimmed = text.trim();
  return INVARIANT_FLOAT.test(trimmed) ? Number(trimmed) : null;
}
