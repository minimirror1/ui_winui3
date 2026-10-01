import { describe, expect, it } from "vitest";
import { buildMappingEditorRows, tryBuildMappings, type MappingEditorRow } from "./mappingEditor";

describe("buildMappingEditorRows", () => {
  it("dedupes server objects by object id, first occurrence wins", () => {
    const { serverRows } = buildMappingEditorRows(
      [
        { objectId: "obj-1", objectName: "Arm" },
        { objectId: "obj-1", objectName: "Arm (duplicate)" },
      ],
      [],
    );

    expect(serverRows).toEqual([{ objectId: "obj-1", objectName: "Arm", localObjectIdText: "" }]);
  });

  it("drops blank object ids", () => {
    const { serverRows } = buildMappingEditorRows([{ objectId: "   ", objectName: "Nameless" }], []);
    expect(serverRows).toEqual([]);
  });

  it("prefills each server row's local id from the current mappings", () => {
    const { serverRows } = buildMappingEditorRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [{ deviceId: 3, objectId: "obj-1" }],
    );
    expect(serverRows[0].localObjectIdText).toBe("3");
  });

  it("splits mappings pointing at an object no longer on the server into missingRows, ascending by device id", () => {
    const { serverRows, missingRows } = buildMappingEditorRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [
        { deviceId: 7, objectId: "obj-stale" },
        { deviceId: 2, objectId: "obj-also-stale" },
        { deviceId: 3, objectId: "obj-1" },
      ],
    );

    expect(serverRows).toEqual([{ objectId: "obj-1", objectName: "Arm", localObjectIdText: "3" }]);
    expect(missingRows).toEqual([
      { objectId: "obj-also-stale", objectName: null, localObjectIdText: "2" },
      { objectId: "obj-stale", objectName: null, localObjectIdText: "7" },
    ]);
  });
});

describe("tryBuildMappings", () => {
  const row = (objectId: string, localObjectIdText: string): MappingEditorRow => ({
    objectId,
    objectName: null,
    localObjectIdText,
  });

  it("skips rows with a blank local id — an empty id deletes that mapping", () => {
    const result = tryBuildMappings([row("obj-1", ""), row("obj-2", "  ")]);
    expect(result).toEqual({ ok: true, mappings: [] });
  });

  it("builds a mapping entry per non-blank row", () => {
    const result = tryBuildMappings([row("obj-1", "3"), row("obj-2", "7")]);
    expect(result).toEqual({
      ok: true,
      mappings: [
        { deviceId: 3, objectId: "obj-1" },
        { deviceId: 7, objectId: "obj-2" },
      ],
    });
  });

  it("rejects a non-numeric local id", () => {
    expect(tryBuildMappings([row("obj-1", "abc")])).toEqual({ ok: false, error: "non-numeric" });
    expect(tryBuildMappings([row("obj-1", "1.5")])).toEqual({ ok: false, error: "non-numeric" });
  });

  it("rejects duplicate local ids across rows", () => {
    expect(tryBuildMappings([row("obj-1", "3"), row("obj-2", "3")])).toEqual({
      ok: false,
      error: "duplicate",
    });
  });

  it("accepts a signed integer, trimmed", () => {
    expect(tryBuildMappings([row("obj-1", "  +3  ")])).toEqual({
      ok: true,
      mappings: [{ deviceId: 3, objectId: "obj-1" }],
    });
    expect(tryBuildMappings([row("obj-1", "-3")])).toEqual({
      ok: true,
      mappings: [{ deviceId: -3, objectId: "obj-1" }],
    });
  });
});
