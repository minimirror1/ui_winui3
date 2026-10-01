/**
 * Port of the raw↔angle half of `Core/Models/MotorState.cs` / `acc_protocol::motors::MotorState`
 * (`ConvertRawToAngle`/`ConvertAngleToRaw`), used by the motor grid's slider to preview the angle
 * while dragging and to compute the raw `position` `device_move_motor` expects on commit. Also
 * ports `PositionDisplay`/`FormatRawValue` (`acc_protocol::motors::{position_display,
 * format_raw_value, format_one_decimal}`) so the optimistic MoveMotor update in
 * `deviceDetailStore` can refresh the label immediately, matching WinUI's
 * `NotifyPropertyChangedFor(nameof(PositionDisplay))`.
 */

export interface MotorRange {
  minAngle: number;
  maxAngle: number;
  minRaw: number;
  maxRaw: number;
}

/** `HasValidRange` — both spans must be non-zero, or raw/angle values pass through unchanged. */
function hasValidRange(range: MotorRange): boolean {
  return (
    Math.abs(range.maxAngle - range.minAngle) > 0 && Math.abs(range.maxRaw - range.minRaw) > 0
  );
}

/** `MotorState.Clamp` — tolerates a reversed range by swapping the bounds. */
function clampRange(value: number, minimum: number, maximum: number): number {
  const [low, high] = minimum > maximum ? [maximum, minimum] : [minimum, maximum];
  return Math.min(Math.max(value, low), high);
}

/** `ConvertRawToAngle`. */
export function rawToAngle(range: MotorRange, rawValue: number): number {
  if (!hasValidRange(range)) {
    return rawValue;
  }

  const ratio = (rawValue - range.minRaw) / (range.maxRaw - range.minRaw);
  const angle = range.minAngle + ratio * (range.maxAngle - range.minAngle);
  return clampRange(angle, range.minAngle, range.maxAngle);
}

/** `ConvertAngleToRaw`. */
export function angleToRaw(range: MotorRange, angleValue: number): number {
  if (!hasValidRange(range)) {
    return angleValue;
  }

  const clampedAngle = clampRange(angleValue, range.minAngle, range.maxAngle);
  const ratio = (clampedAngle - range.minAngle) / (range.maxAngle - range.minAngle);
  const rawValue = range.minRaw + ratio * (range.maxRaw - range.minRaw);
  return clampRange(rawValue, range.minRaw, range.maxRaw);
}

/**
 * `Math.Round(double)` — banker's rounding (`MidpointRounding.ToEven`), mirroring
 * `acc_protocol::wire::round_half_even`. JS's own rounding (`Math.round`, `toFixed`) breaks ties
 * away from zero, so exact `.5` raw values need this instead.
 */
function roundHalfEven(value: number): number {
  const truncated = Math.trunc(value);
  const fraction = value - truncated;
  if (Math.abs(fraction) !== 0.5) {
    return Math.round(value);
  }

  return truncated % 2 === 0 ? truncated : truncated + Math.sign(fraction);
}

/**
 * .NET's `"0.0"` custom format: one decimal, midpoints away from zero. JS's `toFixed` rounds
 * binary floating point, which can go either way on an exact `.05`, so the midpoint is resolved
 * on the scaled value first, matching `acc_protocol::motors::format_one_decimal`.
 */
function formatOneDecimal(value: number): string {
  const scaled = value * 10;
  const rounded = (scaled >= 0 ? Math.floor(scaled + 0.5) : Math.ceil(scaled - 0.5)) / 10;
  return rounded.toFixed(1);
}

/** `MotorState.FormatRawValue` — integral raws print without a decimal point. */
function formatRawValue(rawValue: number): string {
  const rounded = roundHalfEven(rawValue);
  if (Math.abs(rawValue - rounded) < 0.0001) {
    return rounded.toFixed(0);
  }
  return formatOneDecimal(rawValue);
}

/** `PositionDisplay` — `"120.0°(2048)"`. */
export function formatPositionDisplay(range: MotorRange, position: number): string {
  const angle = formatOneDecimal(rawToAngle(range, position));
  const raw = formatRawValue(position);
  return `${angle}°(${raw})`;
}
