import { describe, expect, it } from "vitest";
import { linkedObjetName, resolveDeviceDisplayName } from "./deviceName";

const t = (key: string, options?: Record<string, unknown>) => `${key}:${options?.id}`;

describe("resolveDeviceDisplayName", () => {
  it.each([
    ["empty string", "", 3],
    ["whitespace only", "   ", 3],
    ["literal English default", "Device 3", 3],
    ["case-insensitive", "device 3", 3],
    ["extra whitespace", "Device   3", 3],
    ["leading zeros", "Device 03", 3],
    ["the localized default", "Device_DefaultName:3", 3],
  ])("treats %s as a placeholder for id %i", (_label, name, id) => {
    expect(resolveDeviceDisplayName({ id, savedName: name }, t)).toBe(`Device_DefaultName:${id}`);
  });

  it.each([
    ["a custom user name", "Left Arm", 7],
    ["a default for a different id", "Device 7", 3],
    ["a non-matching suffix", "Device 3x", 3],
  ])("shows %s verbatim", (_label, name, id) => {
    expect(resolveDeviceDisplayName({ id, savedName: name }, t)).toBe(name);
  });

  it("treats null/undefined the same as empty", () => {
    expect(resolveDeviceDisplayName({ id: 5, savedName: null, objetName: undefined }, t)).toBe("Device_DefaultName:5");
    expect(resolveDeviceDisplayName({ id: 5 }, t)).toBe("Device_DefaultName:5");
  });

  it("a real saved name wins over the objet and live names", () => {
    expect(resolveDeviceDisplayName({ id: 1, savedName: "Left Arm", objetName: "글로시헤드 LLM", liveName: "Live" }, t)).toBe(
      "Left Arm",
    );
  });

  it("a placeholder or empty saved name falls through to the linked objet name", () => {
    expect(resolveDeviceDisplayName({ id: 1, savedName: "Device 1", objetName: "글로시헤드 LLM" }, t)).toBe("글로시헤드 LLM");
    expect(resolveDeviceDisplayName({ id: 1, savedName: "", objetName: "글로시헤드 LLM" }, t)).toBe("글로시헤드 LLM");
  });

  it("the live device name stands in for an objet name the mappings do not know", () => {
    expect(resolveDeviceDisplayName({ id: 1, savedName: null, objetName: null, liveName: "Head" }, t)).toBe("Head");
    expect(resolveDeviceDisplayName({ id: 1, objetName: "Objet", liveName: "Head" }, t)).toBe("Objet");
  });

  it("a scanned empty live name never hides a saved name", () => {
    expect(resolveDeviceDisplayName({ id: 2, savedName: "Tail", liveName: "" }, t)).toBe("Tail");
  });

  it("falls back to the default when every source is empty or a placeholder", () => {
    expect(resolveDeviceDisplayName({ id: 4, savedName: "Device 4", objetName: "", liveName: " " }, t)).toBe("Device_DefaultName:4");
  });
});

describe("linkedObjetName", () => {
  const mappings = [
    { deviceId: 1, objectId: "o1" },
    { deviceId: 2, objectId: "o-gone" },
    { deviceId: 3, objectId: "o3" },
  ];
  const objects = [
    { objectId: "o1", objectName: "Arm" },
    { objectId: "o3", objectName: null },
  ];

  it("follows the device's mapping to its objet name", () => {
    expect(linkedObjetName(1, mappings, objects)).toBe("Arm");
  });

  it("is null when unmapped, mapped to an unknown objet, or the objet has no name", () => {
    expect(linkedObjetName(9, mappings, objects)).toBeNull();
    expect(linkedObjetName(2, mappings, objects)).toBeNull();
    expect(linkedObjetName(3, mappings, objects)).toBeNull();
  });
});
