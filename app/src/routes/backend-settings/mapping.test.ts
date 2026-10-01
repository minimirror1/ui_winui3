import { describe, expect, it } from "vitest";
import { buildMappingRows } from "./mapping";

const NOT_IN_SERVER_LIST = "현재 서버 목록에 없음";

describe("buildMappingRows", () => {
  it("shows an empty local id for a server object nothing maps to", () => {
    const rows = buildMappingRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [],
      NOT_IN_SERVER_LIST,
    );

    expect(rows).toEqual([{ objectId: "obj-1", objectName: "Arm", localObjectIdText: "" }]);
  });

  it("maps a server object to the device id whose mapping points at it", () => {
    const rows = buildMappingRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [{ deviceId: 3, objectId: "obj-1" }],
      NOT_IN_SERVER_LIST,
    );

    expect(rows).toEqual([{ objectId: "obj-1", objectName: "Arm", localObjectIdText: "3" }]);
  });

  // The `localObjectId == 0` heuristic (`docs/migration-status.md` row "오브제 매핑 표시"): WinUI's
  // `Dictionary.FirstOrDefault` returns `(0, null)` on no match, so device id 0 and "unmapped"
  // are otherwise indistinguishable there. These two cases must stay distinguishable here.
  it("shows local id 0 when device 0 genuinely maps to the object", () => {
    const rows = buildMappingRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [{ deviceId: 0, objectId: "obj-1" }],
      NOT_IN_SERVER_LIST,
    );

    expect(rows).toEqual([{ objectId: "obj-1", objectName: "Arm", localObjectIdText: "0" }]);
  });

  it("does not confuse device id 0 mapped elsewhere with an unmapped object", () => {
    const rows = buildMappingRows(
      [
        { objectId: "obj-1", objectName: "Arm" },
        { objectId: "obj-2", objectName: "Leg" },
      ],
      [{ deviceId: 0, objectId: "obj-2" }],
      NOT_IN_SERVER_LIST,
    );

    expect(rows).toEqual([
      { objectId: "obj-1", objectName: "Arm", localObjectIdText: "" },
      { objectId: "obj-2", objectName: "Leg", localObjectIdText: "0" },
    ]);
  });

  it("appends a row for a mapping whose object id is not in the known server list", () => {
    const rows = buildMappingRows(
      [{ objectId: "obj-1", objectName: "Arm" }],
      [
        { deviceId: 3, objectId: "obj-1" },
        { deviceId: 7, objectId: "obj-stale" },
      ],
      NOT_IN_SERVER_LIST,
    );

    expect(rows).toEqual([
      { objectId: "obj-1", objectName: "Arm", localObjectIdText: "3" },
      { objectId: "obj-stale", objectName: NOT_IN_SERVER_LIST, localObjectIdText: "7" },
    ]);
  });

  it("orders appended stale rows by ascending device id", () => {
    const rows = buildMappingRows(
      [],
      [
        { deviceId: 5, objectId: "obj-b" },
        { deviceId: 2, objectId: "obj-a" },
      ],
      NOT_IN_SERVER_LIST,
    );

    expect(rows.map((row) => row.localObjectIdText)).toEqual(["2", "5"]);
  });
});
