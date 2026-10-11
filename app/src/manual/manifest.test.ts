import { describe, expect, it } from "vitest";
import { buildManifest, flattenManifest, SECTION_ORDER } from "./manifest";
import { getAllTopics } from "./loader";

describe("buildManifest — real ko topics", () => {
  const manifest = buildManifest(getAllTopics("ko"));

  it("orders sections operate → setup → troubleshoot", () => {
    expect(manifest.map((s) => s.section)).toEqual(SECTION_ORDER);
  });

  it("nests getting-started-advanced under getting-started", () => {
    const setupSection = manifest.find((s) => s.section === "setup")!;
    const parent = setupSection.topics.find((t) => t.id === "getting-started")!;

    expect(parent.children.map((c) => c.id)).toEqual(["getting-started-advanced"]);
  });

  it("puts troubleshooting-basics under the troubleshoot section with no children", () => {
    const troubleshootSection = manifest.find((s) => s.section === "troubleshoot")!;

    expect(troubleshootSection.topics).toHaveLength(1);
    expect(troubleshootSection.topics[0]).toMatchObject({ id: "troubleshooting-basics", children: [] });
  });
});

describe("flattenManifest", () => {
  it("visits a parent immediately followed by its children, then the next top-level topic", () => {
    const flat = flattenManifest(buildManifest(getAllTopics("ko")));

    expect(flat.map((t) => t.id)).toEqual([
      "getting-started",
      "getting-started-advanced",
      "troubleshooting-basics",
    ]);
  });
});
