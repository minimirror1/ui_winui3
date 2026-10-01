import { describe, expect, it } from "vitest";
import {
  deviceCardStatusLabel,
  hiddenWhen,
  motionStateButtonIcon,
  motionStateButtonLabel,
  visibleWhen,
} from "./status";

describe("deviceCardStatusLabel", () => {
  it.each([
    ["Playing", "Playing"],
    ["Ready", "Ready"],
    ["Fault", "Fault"],
    ["Idle", "Idle"],
    ["something-unknown", "Idle"],
  ])("labels %s as %s", (status, expected) => {
    expect(deviceCardStatusLabel(status)).toBe(expected);
  });
});

describe("motionStateButtonLabel", () => {
  it.each([
    ["Playing", "Stop"],
    ["Paused", "Play"],
    ["Stopped", "Play"],
    ["Idle", "Play"],
  ])("labels %s as %s", (state, expected) => {
    expect(motionStateButtonLabel(state)).toBe(expected);
  });
});

describe("motionStateButtonIcon", () => {
  it("returns the MDL2 stop glyph while Playing, else the play glyph", () => {
    expect(motionStateButtonIcon("Playing")).toBe("");
    expect(motionStateButtonIcon("Paused")).toBe("");
    expect(motionStateButtonIcon("Idle")).toBe("");
  });
});

describe("visibleWhen / hiddenWhen", () => {
  it("visibleWhen mirrors BoolToVisibilityConverter", () => {
    expect(visibleWhen(true)).toBe(true);
    expect(visibleWhen(false)).toBe(false);
  });

  it("hiddenWhen mirrors InverseBoolToVisibilityConverter (visible iff condition is false)", () => {
    expect(hiddenWhen(true)).toBe(false);
    expect(hiddenWhen(false)).toBe(true);
  });
});
