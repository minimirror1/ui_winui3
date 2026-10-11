import { describe, expect, it } from "vitest";
import { buildManifest, flattenManifest, SECTION_ORDER } from "./manifest";
import { getAllTopics, type Topic } from "./loader";

function topic(overrides: Partial<Topic>): Topic {
  return {
    id: "t",
    title: "T",
    section: "setup",
    order: 10,
    summary: "s",
    keywords: [],
    screens: [],
    body: "",
    ...overrides,
  };
}

describe("buildManifest", () => {
  it("orders sections operate → setup → troubleshoot regardless of input order", () => {
    const manifest = buildManifest([
      topic({ id: "a", section: "troubleshoot" }),
      topic({ id: "b", section: "operate" }),
      topic({ id: "c", section: "setup" }),
    ]);

    expect(manifest.map((s) => s.section)).toEqual(SECTION_ORDER);
  });

  it("nests children under their parent, sorted by order", () => {
    const manifest = buildManifest([
      topic({ id: "parent", section: "setup", order: 10 }),
      topic({ id: "child-2", section: "setup", order: 20, parent: "parent" }),
      topic({ id: "child-1", section: "setup", order: 10, parent: "parent" }),
    ]);

    const setupSection = manifest.find((s) => s.section === "setup")!;
    expect(setupSection.topics).toHaveLength(1);
    expect(setupSection.topics[0].children.map((c) => c.id)).toEqual(["child-1", "child-2"]);
  });

  it("gives a topic with no children an empty children array", () => {
    const manifest = buildManifest([topic({ id: "solo", section: "troubleshoot" })]);

    const troubleshootSection = manifest.find((s) => s.section === "troubleshoot")!;
    expect(troubleshootSection.topics).toMatchObject([{ id: "solo", children: [] }]);
  });
});

describe("flattenManifest", () => {
  it("visits a parent immediately followed by its children, then the next top-level topic", () => {
    const manifest = buildManifest([
      topic({ id: "a", section: "operate", order: 10 }),
      topic({ id: "a-child", section: "operate", order: 10, parent: "a" }),
      topic({ id: "b", section: "operate", order: 20 }),
    ]);

    expect(flattenManifest(manifest).map((t) => t.id)).toEqual(["a", "a-child", "b"]);
  });
});

describe("buildManifest — real ko topics", () => {
  it("orders sections operate → setup → troubleshoot and nests device-power/files/inspect under device-detail", () => {
    const manifest = buildManifest(getAllTopics("ko"));
    expect(manifest.map((s) => s.section)).toEqual(SECTION_ORDER);

    const operate = manifest.find((s) => s.section === "operate")!;
    const deviceDetail = operate.topics.find((t) => t.id === "device-detail")!;
    expect(deviceDetail.children.map((c) => c.id)).toEqual(["device-power", "device-files", "device-inspect"]);
  });
});
