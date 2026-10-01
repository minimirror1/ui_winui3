/**
 * Port of the raw↔angle half of `Core/Models/MotorState.cs` / `acc_protocol::motors::MotorState`
 * (`ConvertRawToAngle`/`ConvertAngleToRaw`), used by the motor grid's slider to preview the angle
 * while dragging and to compute the raw `position` `device_move_motor` expects on commit.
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
