import { describe, expect, it } from "vitest";
import { mergeDevices, normalizeName, suggestMappings, summarizeRows, summaryKey, uniqueObjects } from "./suggestMappings";

const devices = [
  { id: 1, name: "Arm-01" },
  { id: 2, name: "Head" },
  { id: 3, name: "Tail" },
];

describe("suggestMappings", () => {
  it("prefers a saved mapping whose object is on this PC", () => {
    const rows = suggestMappings({
      devices,
      objects: [{ objectId: "o-head", objectName: "Head" }, { objectId: "o-x", objectName: "X" }],
      savedMappings: [{ deviceId: 2, objectId: "o-x" }],
      existing: {},
      allowCreate: true,
    });
    expect(rows["2"].target).toEqual({ kind: "object", objectId: "o-x" });
  });

  it("matches names ignoring case, spaces, - and _", () => {
    expect(normalizeName(" Arm_01 ")).toBe(normalizeName("arm 01"));
    const rows = suggestMappings({
      devices,
      objects: [{ objectId: "o-arm", objectName: "arm 01" }],
      savedMappings: [],
      existing: {},
      allowCreate: true,
    });
    expect(rows["1"].target).toEqual({ kind: "object", objectId: "o-arm" });
    // The PC has objects, so the rest are left unlinked rather than created.
    expect(rows["2"].target).toEqual({ kind: "none" });
  });

  it("creates for every device on a PC without objects, unless creating is not allowed", () => {
    const base = { devices, objects: [], savedMappings: [], existing: {} };
    expect(Object.values(suggestMappings({ ...base, allowCreate: true })).map((row) => row.target.kind)).toEqual(["create", "create", "create"]);
    expect(Object.values(suggestMappings({ ...base, allowCreate: false })).map((row) => row.target.kind)).toEqual(["none", "none", "none"]);
  });

  it("keeps touched rows and never suggests their object for another device", () => {
    const rows = suggestMappings({
      devices,
      objects: [{ objectId: "o-head", objectName: "Head" }],
      savedMappings: [],
      existing: { "3": { name: "Tail", target: { kind: "object", objectId: "o-head" }, touched: true } },
      allowCreate: true,
    });
    expect(rows["3"]).toEqual({ name: "Tail", target: { kind: "object", objectId: "o-head" }, touched: true });
    expect(rows["2"].target).toEqual({ kind: "none" });
  });

  it("a re-suggest keeps each row's typed new objet name", () => {
    const rows = suggestMappings({
      devices,
      objects: [],
      savedMappings: [],
      existing: {
        "1": { name: "Arm", target: { kind: "create" }, newName: "Left arm", touched: true },
        "2": { name: "Head", target: { kind: "create" }, newName: "장치 2", touched: false },
      },
      allowCreate: true,
    });
    expect(rows["1"]).toEqual({ name: "Arm-01", target: { kind: "create" }, newName: "Left arm", touched: true });
    expect(rows["2"]).toEqual({ name: "Head", target: { kind: "create" }, newName: "장치 2", touched: false });
    expect(rows["3"].newName).toBeUndefined();
  });

  it("suggests each object for one device only", () => {
    const rows = suggestMappings({
      devices: [{ id: 1, name: "Head" }, { id: 2, name: "head" }],
      objects: [{ objectId: "o", objectName: "Head" }],
      savedMappings: [],
      existing: {},
      allowCreate: true,
    });
    expect(summarizeRows(rows)).toEqual({ matched: 1, create: 0, none: 1 });
  });

  it("summaryKey drops zero-count clauses and says 'all' only when nothing is left unlinked", () => {
    expect(summaryKey({ matched: 1, create: 2, none: 1 })).toBe("RegWizard_Devices_Summary_Both");
    expect(summaryKey({ matched: 2, create: 0, none: 0 })).toBe("RegWizard_Devices_Summary_AllMatched");
    expect(summaryKey({ matched: 2, create: 0, none: 1 })).toBe("RegWizard_Devices_Summary_SomeMatched");
    expect(summaryKey({ matched: 0, create: 2, none: 0 })).toBe("RegWizard_Devices_Summary_AllCreate");
    expect(summaryKey({ matched: 0, create: 2, none: 1 })).toBe("RegWizard_Devices_Summary_SomeCreate");
    expect(summaryKey({ matched: 0, create: 0, none: 3 })).toBeNull();
    expect(summaryKey({ matched: 0, create: 0, none: 0 })).toBeNull();
  });
});

describe("mergeDevices / uniqueObjects", () => {
  it("unions saved, found and mapping-only devices by id, a found name winning", () => {
    expect(
      mergeDevices([{ id: 2, name: "Old" }], [{ id: 2, name: "New" }, { id: 1, name: "One" }], [{ deviceId: 9, objectId: "o" }], (id) => `장치 ${id}`),
    ).toEqual([
      { id: 1, name: "One" },
      { id: 2, name: "New" },
      { id: 9, name: "장치 9" },
    ]);
  });

  it("a blank found name never overrides a saved name, but still adds an unknown device", () => {
    expect(
      mergeDevices([{ id: 1, name: "Arm" }], [{ id: 1, name: "" }, { id: 2, name: " " }], [], (id) => `장치 ${id}`),
    ).toEqual([
      { id: 1, name: "Arm" },
      { id: 2, name: " " },
    ]);
  });

  it("dedupes objects by id and drops blank ids", () => {
    expect(uniqueObjects([{ objectId: "a", objectName: "A" }, { objectId: "a", objectName: "dup" }, { objectId: " ", objectName: "blank" }])).toEqual([
      { objectId: "a", objectName: "A" },
    ]);
  });
});
