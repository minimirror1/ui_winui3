import { describe, expect, it } from "vitest";
import {
  boolToColorBrush,
  boolToRelayLockBrush,
  deviceCardStatusBrush,
  motionStateBrush,
  motorErrorBrush,
  opsCompareStatusBrush,
  opsDeviceStatusBadgeBrush,
  opsDiffDayTextBrush,
  opsDiffHighlight,
  powerStatusBrush,
  powerStatusDangerBrush,
} from "./color";

describe("boolToColorBrush", () => {
  it("connected is var(--conn-connected) #4CC980, disconnected is var(--conn-disconnected) #808080", () => {
    expect(boolToColorBrush(true)).toBe("var(--conn-connected)");
    expect(boolToColorBrush(false)).toBe("var(--conn-disconnected)");
  });
});

describe("motorErrorBrush", () => {
  it("error is var(--conn-motor-error) #DC3545, else transparent", () => {
    expect(motorErrorBrush(true)).toBe("var(--conn-motor-error)");
    expect(motorErrorBrush(false)).toBe("transparent");
  });
});

describe("deviceCardStatusBrush", () => {
  it.each([
    ["Playing", "var(--conn-accent)"],
    ["Ready", "var(--conn-success)"],
    ["Fault", "var(--conn-fault)"],
    ["Idle", "var(--conn-neutral)"],
    ["unknown", "var(--conn-neutral)"],
  ])("%s -> %s", (status, expected) => {
    expect(deviceCardStatusBrush(status)).toBe(expected);
  });
});

describe("motionStateBrush", () => {
  it.each([
    ["Playing", "var(--conn-accent)"],
    ["Paused", "var(--conn-accent)"],
    ["Stopped", "var(--conn-neutral)"],
    ["Idle", "var(--conn-neutral)"],
  ])("%s -> %s", (state, expected) => {
    expect(motionStateBrush(state)).toBe(expected);
  });
});

describe("powerStatusBrush", () => {
  it.each([
    ["ON", "var(--conn-success)"],
    ["on", "var(--conn-success)"],
    ["OFF", "var(--conn-neutral)"],
    [null, "var(--conn-neutral)"],
    [undefined, "var(--conn-neutral)"],
  ])("%s -> %s", (status, expected) => {
    expect(powerStatusBrush(status)).toBe(expected);
  });
});

describe("powerStatusDangerBrush", () => {
  it.each([
    ["ON", "var(--conn-danger)"],
    ["on", "var(--conn-danger)"],
    ["OFF", "var(--conn-neutral)"],
    [null, "var(--conn-neutral)"],
  ])("%s -> %s", (status, expected) => {
    expect(powerStatusDangerBrush(status)).toBe(expected);
  });
});

describe("boolToRelayLockBrush", () => {
  it("unlocked (true) is var(--conn-success) #6CCB5F, else neutral", () => {
    expect(boolToRelayLockBrush(true)).toBe("var(--conn-success)");
    expect(boolToRelayLockBrush(false)).toBe("var(--conn-neutral)");
  });
});

describe("opsDiffHighlight", () => {
  it("diff row is the amber alpha-45/255 token, else transparent", () => {
    expect(opsDiffHighlight(true)).toBe("var(--ops-diff-highlight)");
    expect(opsDiffHighlight(false)).toBe("transparent");
  });
});

describe("opsCompareStatusBrush", () => {
  it.each([
    ["match", "var(--ops-match)"],
    ["diff", "var(--ops-diff)"],
    ["error", "var(--ops-error)"],
    ["unknown", "var(--ops-error)"],
  ])("%s -> %s", (status, expected) => {
    expect(opsCompareStatusBrush(status)).toBe(expected);
  });
});

describe("opsDiffDayTextBrush", () => {
  it("diff (true) is amber, else muted", () => {
    expect(opsDiffDayTextBrush(true)).toBe("var(--ops-diff)");
    expect(opsDiffDayTextBrush(false)).toBe("var(--ops-diff-muted)");
  });
});

describe("opsDeviceStatusBadgeBrush", () => {
  it.each([
    ["ok", "var(--ops-match)"],
    ["diff", "var(--ops-diff)"],
    ["err", "var(--ops-error)"],
    ["idle", "var(--ops-idle)"],
    ["unknown", "var(--ops-idle)"],
  ])("%s -> %s", (status, expected) => {
    expect(opsDeviceStatusBadgeBrush(status)).toBe(expected);
  });
});
