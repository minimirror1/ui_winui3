import { describe, expect, it } from "vitest";
import { angleToRaw, formatPositionDisplay, rawToAngle, type MotorRange } from "./motor";

/** Port of `acc-protocol/tests/motor_state.rs`'s raw↔angle cases. */
const RANGE: MotorRange = { minAngle: 0, maxAngle: 180, minRaw: 0, maxRaw: 3072 };

describe("motor raw/angle conversion", () => {
  it("maps raw position into the configured angle range", () => {
    expect(rawToAngle(RANGE, 2048)).toBeCloseTo(120, 1);
  });

  it("maps angle into the configured raw range", () => {
    expect(angleToRaw(RANGE, 120)).toBeCloseTo(2048, 1);
  });

  it("clamps raw-to-angle conversion to the configured bounds", () => {
    expect(rawToAngle(RANGE, -500)).toBeCloseTo(0, 1);
    expect(rawToAngle(RANGE, 9999)).toBeCloseTo(180, 1);
  });

  it("clamps angle-to-raw conversion to the configured bounds", () => {
    expect(angleToRaw(RANGE, -30)).toBeCloseTo(0, 1);
    expect(angleToRaw(RANGE, 400)).toBeCloseTo(3072, 1);
  });

  it("passes values through without a usable range", () => {
    const empty: MotorRange = { minAngle: 0, maxAngle: 0, minRaw: 0, maxRaw: 0 };

    expect(rawToAngle(empty, 1234)).toBeCloseTo(1234, 1);
    expect(angleToRaw(empty, 55)).toBeCloseTo(55, 1);
  });
});

/** Port of `acc-protocol/tests/motor_state.rs`'s `position_display` cases. */
describe("formatPositionDisplay", () => {
  it("shows angle and raw data together", () => {
    expect(formatPositionDisplay(RANGE, 2048)).toBe("120.0°(2048)");
  });

  it("keeps one decimal for fractional raw values", () => {
    expect(formatPositionDisplay(RANGE, 2048.5)).toBe("120.0°(2048.5)");
  });

  it("falls back to the raw value without a usable range", () => {
    const empty: MotorRange = { minAngle: 0, maxAngle: 0, minRaw: 0, maxRaw: 0 };

    expect(formatPositionDisplay(empty, 1234)).toBe("1234.0°(1234)");
  });
});
