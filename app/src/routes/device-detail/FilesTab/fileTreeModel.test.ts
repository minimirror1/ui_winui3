import { describe, expect, it } from "vitest";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import { buildFileTree } from "./fileTreeModel";

function entry(overrides: Partial<FileEntryDto> & Pick<FileEntryDto, "name">): FileEntryDto {
  return {
    isDirectory: false,
    parentIndex: -1,
    size: 0,
    path: overrides.name,
    ...overrides,
  };
}

/** The shape GET_FILES reports for the virtual device's `Setting/` + `Media/` layout. */
const LISTING: FileEntryDto[] = [
  entry({ name: "Media", path: "Media", isDirectory: true, parentIndex: -1 }),
  entry({ name: "MT_2.CSV", path: "Media/MT_2.CSV", parentIndex: 0, size: 24 }),
  entry({ name: "MT_3.CSV", path: "Media/MT_3.CSV", parentIndex: 0, size: 24 }),
  entry({ name: "Setting", path: "Setting", isDirectory: true, parentIndex: -1 }),
  entry({ name: "MT_ST.TXT", path: "Setting/MT_ST.TXT", parentIndex: 3, size: 11 }),
];

describe("buildFileTree", () => {
  it("restores the tree from the parent indices", () => {
    const roots = buildFileTree(LISTING);

    expect(roots.map((node) => node.name)).toEqual(["Media", "Setting"]);
    expect(roots[0].children.map((node) => node.path)).toEqual([
      "Media/MT_2.CSV",
      "Media/MT_3.CSV",
    ]);
    expect(roots[1].children.map((node) => node.path)).toEqual(["Setting/MT_ST.TXT"]);
  });

  it("keeps the listing's order within each level", () => {
    const roots = buildFileTree([
      entry({ name: "Dir", path: "Dir", isDirectory: true }),
      entry({ name: "c", path: "Dir/c", parentIndex: 0 }),
      entry({ name: "a", path: "Dir/a", parentIndex: 0 }),
      entry({ name: "b", path: "Dir/b", parentIndex: 0 }),
    ]);

    expect(roots[0].children.map((node) => node.name)).toEqual(["c", "a", "b"]);
  });

  it("carries the size GET_FILES reported, since the truncation check compares against it", () => {
    const roots = buildFileTree(LISTING);

    expect(roots[1].children[0].size).toBe(11);
    expect(roots[1].children[0].isDirectory).toBe(false);
    expect(roots[1].isDirectory).toBe(true);
  });

  it("nests deeper than one level", () => {
    const roots = buildFileTree([
      entry({ name: "Midi", path: "Midi", isDirectory: true }),
      entry({ name: "motor", path: "Midi/motor", isDirectory: true, parentIndex: 0 }),
      entry({ name: "placeholder.txt", path: "Midi/motor/placeholder.txt", parentIndex: 1 }),
    ]);

    expect(roots[0].children[0].children[0].path).toBe("Midi/motor/placeholder.txt");
  });

  it("treats a parent index past the end of the listing as a root", () => {
    // 장치가 목록을 항목 중간에서 자르면 뒤쪽 항목이 사라져 부모 인덱스가 범위를 벗어난다.
    // 그래도 도착한 것은 다 보여준다 (C# 과 같은 선택).
    const roots = buildFileTree([
      entry({ name: "Dir", path: "Dir", isDirectory: true }),
      entry({ name: "orphan", path: "Dir/orphan", parentIndex: 7 }),
    ]);

    expect(roots.map((node) => node.name)).toEqual(["Dir", "orphan"]);
  });

  it("returns nothing for an empty listing", () => {
    expect(buildFileTree([])).toEqual([]);
  });

  it("does not hang on an entry that claims to be its own parent", () => {
    // 그런 항목은 어느 루트에서도 닿지 않으므로 WinUI TreeView 에서도 그려지지 않는다.
    const roots = buildFileTree([
      entry({ name: "Dir", path: "Dir", isDirectory: true }),
      entry({ name: "self", path: "Dir/self", parentIndex: 1 }),
    ]);

    expect(roots.map((node) => node.name)).toEqual(["Dir"]);
  });

  it("does not hang on two entries that claim each other as parents", () => {
    const roots = buildFileTree([
      entry({ name: "Dir", path: "Dir", isDirectory: true }),
      entry({ name: "a", path: "Dir/a", parentIndex: 2 }),
      entry({ name: "b", path: "Dir/b", parentIndex: 1 }),
    ]);

    expect(roots.map((node) => node.name)).toEqual(["Dir"]);
  });
});
