import { describe, expect, it } from "vitest";
import { applyObjetNamesToSavedDevices } from "./savedDeviceNames";

const saved = [
  { id: 1, name: "Device 1", note: "memo" },
  { id: 2, name: "Head", note: null },
];

describe("applyObjetNamesToSavedDevices", () => {
  it("updates an existing entry's name and keeps its note", () => {
    expect(applyObjetNamesToSavedDevices(saved, [{ deviceId: 1, objetName: "글로시헤드 LLM" }])).toEqual([
      { id: 1, name: "글로시헤드 LLM", note: "memo" },
      { id: 2, name: "Head", note: null },
    ]);
  });

  it("creates a missing entry without a note and leaves other devices unchanged", () => {
    expect(applyObjetNamesToSavedDevices(saved, [{ deviceId: 5, objetName: " Tail " }])).toEqual([
      ...saved,
      { id: 5, name: "Tail", note: null },
    ]);
    expect(applyObjetNamesToSavedDevices([], [{ deviceId: 5, objetName: "Tail" }])).toEqual([{ id: 5, name: "Tail", note: null }]);
  });

  it("skips empty/missing objet names and returns null when nothing changes", () => {
    expect(
      applyObjetNamesToSavedDevices(saved, [
        { deviceId: 1, objetName: "" },
        { deviceId: 1, objetName: "  " },
        { deviceId: 3, objetName: null },
        { deviceId: 4, objetName: undefined },
        { deviceId: 2, objetName: "Head" },
      ]),
    ).toBeNull();
  });

  it("does not mutate the input list", () => {
    const input = saved.map((device) => ({ ...device }));
    applyObjetNamesToSavedDevices(input, [{ deviceId: 1, objetName: "New" }]);
    expect(input).toEqual(saved);
  });

  it("keeps an existing three-part name, while other names are replaced and new ids appended", () => {
    const input = [
      { id: 1, name: "곰_01_A", note: "memo" },
      { id: 2, name: "곰_01", note: null },
    ];
    expect(
      applyObjetNamesToSavedDevices(input, [
        { deviceId: 1, objetName: "곰" },
        { deviceId: 2, objetName: "곰" },
        { deviceId: 3, objetName: "곰" },
      ]),
    ).toEqual([
      { id: 1, name: "곰_01_A", note: "memo" },
      { id: 2, name: "곰", note: null },
      { id: 3, name: "곰", note: null },
    ]);
    expect(applyObjetNamesToSavedDevices(input, [{ deviceId: 1, objetName: "곰" }])).toBeNull();
  });
});
