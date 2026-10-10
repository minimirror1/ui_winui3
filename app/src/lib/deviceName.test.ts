import { describe, expect, it } from "vitest";
import { displayDeviceName } from "./deviceName";

const t = (key: string, options?: Record<string, unknown>) => `${key}:${options?.id}`;

describe("displayDeviceName", () => {
  it.each([
    ["empty string", "", 3],
    ["literal English default", "Device 3", 3],
    ["case-insensitive", "device 3", 3],
    ["extra whitespace", "Device   3", 3],
    ["leading zeros", "Device 03", 3],
  ])("treats %s as a placeholder for id %i", (_label, name, id) => {
    expect(displayDeviceName(name, id, t)).toBe(`Device_DefaultName:${id}`);
  });

  it.each([
    ["a custom user name", "Left Arm", 7],
    ["a default for a different id", "Device 7", 3],
    ["a non-matching suffix", "Device 3x", 3],
  ])("shows %s verbatim", (_label, name, id) => {
    expect(displayDeviceName(name, id, t)).toBe(name);
  });

  it("treats null/undefined the same as empty", () => {
    expect(displayDeviceName(null, 5, t)).toBe("Device_DefaultName:5");
    expect(displayDeviceName(undefined, 5, t)).toBe("Device_DefaultName:5");
  });
});
