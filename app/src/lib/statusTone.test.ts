import { describe, expect, it } from "vitest";
import { TONE, connectionTone, deviceTone, motionTone, powerTone } from "./statusTone";

describe("deviceTone (ISA-101 calm colours)", () => {
  const base = { isConnected: true, hasError: false, motionState: "Stopped" };
  it.each([
    ["stopped / Ready", base, "neutral"],
    ["idle", { ...base, motionState: "Idle" }, "neutral"],
    ["unknown motion", { ...base, motionState: "whatever" }, "neutral"],
    ["playing", { ...base, motionState: "Playing" }, "active"],
    ["paused", { ...base, motionState: "Paused" }, "active"],
    ["error while playing", { ...base, hasError: true, motionState: "Playing" }, "fault"],
    ["no response beats error", { ...base, isConnected: false, hasError: true }, "offline"],
  ] as const)("%s -> %s", (_name, device, tone) => {
    expect(deviceTone(device)).toBe(tone);
  });
});

describe("motion / power / connection tones", () => {
  it("only Playing and Paused are active", () => {
    expect(motionTone("Playing")).toBe("active");
    expect(motionTone("Paused")).toBe("active");
    expect(motionTone("Stopped")).toBe("neutral");
    expect(motionTone("Idle")).toBe("neutral");
  });

  it("relay ON is normal operation (neutral), OFF/unknown is de-energized (offline)", () => {
    expect(powerTone("ON")).toBe("neutral");
    expect(powerTone("on")).toBe("neutral");
    expect(powerTone("OFF")).toBe("offline");
    expect(powerTone(null)).toBe("offline");
    expect(powerTone(undefined)).toBe("offline");
  });

  it("connected is neutral, disconnected offline", () => {
    expect(connectionTone(true)).toBe("neutral");
    expect(connectionTone(false)).toBe("offline");
  });
});

describe("TONE tokens", () => {
  it("neutral draws no stripe and uses the plain foreground for words; no tone uses a success green", () => {
    expect(TONE.neutral.stripe).toBe("transparent");
    expect(TONE.neutral.text).toBe("hsl(var(--foreground))");
    for (const colors of Object.values(TONE)) {
      for (const value of Object.values(colors)) {
        expect(value).not.toMatch(/success|ready|connected/);
      }
    }
  });

  it("every non-neutral tone resolves to its own --tone-* token", () => {
    for (const tone of ["active", "caution", "fault", "offline"] as const) {
      expect(TONE[tone]).toEqual({
        stripe: `var(--tone-${tone})`,
        fill: `var(--tone-${tone})`,
        text: `var(--tone-${tone})`,
      });
    }
  });
});
