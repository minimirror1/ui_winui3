import { describe, expect, it } from "vitest";
import { buildToc } from "./toc";
import type { RenderedHeading } from "./render";

function heading(level: 2 | 3, text: string, id: string): RenderedHeading {
  return { level, text, id };
}

describe("buildToc", () => {
  it("keeps h2 headings at the top level", () => {
    const toc = buildToc([heading(2, "A", "a"), heading(2, "B", "b")]);

    expect(toc).toEqual([
      { id: "a", text: "A", level: 2, children: [] },
      { id: "b", text: "B", level: 2, children: [] },
    ]);
  });

  it("nests h3 headings under the preceding h2", () => {
    const toc = buildToc([heading(2, "A", "a"), heading(3, "A.1", "a-1"), heading(3, "A.2", "a-2")]);

    expect(toc).toHaveLength(1);
    expect(toc[0].children).toEqual([
      { id: "a-1", text: "A.1", level: 3, children: [] },
      { id: "a-2", text: "A.2", level: 3, children: [] },
    ]);
  });

  it("keeps an h3 with no preceding h2 at the top level instead of dropping it", () => {
    const toc = buildToc([heading(3, "Orphan", "orphan")]);

    expect(toc).toEqual([{ id: "orphan", text: "Orphan", level: 3, children: [] }]);
  });
});
