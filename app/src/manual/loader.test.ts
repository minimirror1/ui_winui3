import { describe, expect, it } from "vitest";
import { SCREEN_KEYS, getAllTopics, getTopic, getTopicForScreen, parseTopic } from "./loader";
import type { Frontmatter } from "./frontmatter";

function fixture(data: Record<string, string | string[]>, body = "Body."): Frontmatter {
  return { data, body };
}

const VALID_DATA: Record<string, string | string[]> = {
  id: "valid-topic",
  title: "제목",
  section: "setup",
  order: "10",
  summary: "요약",
};

describe("parseTopic — validation", () => {
  it("accepts a minimal valid fixture", () => {
    const topic = parseTopic(fixture(VALID_DATA), "valid-topic");

    expect(topic).toMatchObject({
      id: "valid-topic",
      title: "제목",
      section: "setup",
      order: 10,
      summary: "요약",
      keywords: [],
      screens: [],
      body: "Body.",
    });
  });

  it("rejects a 'since' that isn't semver X.Y.Z", () => {
    expect(() => parseTopic(fixture({ ...VALID_DATA, since: "1.2" }), "valid-topic")).toThrow(/since/i);
  });

  it("rejects an unknown screen key", () => {
    expect(() =>
      parseTopic(fixture({ ...VALID_DATA, screens: ["not-a-real-screen"] }), "valid-topic"),
    ).toThrow(/screen/i);
  });

  it("rejects an id that doesn't match the file name", () => {
    expect(() => parseTopic(fixture(VALID_DATA), "different-filename")).toThrow(/match the file name/i);
  });

  it("rejects the reserved id 'index'", () => {
    expect(() => parseTopic(fixture({ ...VALID_DATA, id: "index" }), "index")).toThrow(/reserved/i);
  });

  it("rejects a non-integer order", () => {
    expect(() => parseTopic(fixture({ ...VALID_DATA, order: "10.5" }), "valid-topic")).toThrow(/integer/i);
  });

  it("rejects an unknown section", () => {
    expect(() => parseTopic(fixture({ ...VALID_DATA, section: "nope" }), "valid-topic")).toThrow(/section/i);
  });

  it("parses 'word#anchor' keywords into { word, anchor }", () => {
    const topic = parseTopic(fixture({ ...VALID_DATA, keywords: ["플레인", "단어#anchor-id"] }), "valid-topic");

    expect(topic.keywords).toEqual([{ word: "플레인" }, { word: "단어", anchor: "anchor-id" }]);
  });
});

describe("the real ko/en topic set", () => {
  it("loads the same 3 placeholder topics for ko and en", () => {
    expect(getAllTopics("ko").map((t) => t.id).sort()).toEqual(
      getAllTopics("en").map((t) => t.id).sort(),
    );
    expect(getAllTopics("ko")).toHaveLength(3);
  });

  it("keeps section/parent/order/since/screens identical between ko and en", () => {
    for (const koTopic of getAllTopics("ko")) {
      const enTopic = getTopic("en", koTopic.id)!;
      expect(enTopic.section).toBe(koTopic.section);
      expect(enTopic.parent).toBe(koTopic.parent);
      expect(enTopic.order).toBe(koTopic.order);
      expect(enTopic.since).toBe(koTopic.since);
      expect(enTopic.screens).toEqual(koTopic.screens);
    }
  });

  it("covers every screen key in both languages", () => {
    for (const lang of ["ko", "en"] as const) {
      const topics = getAllTopics(lang);
      for (const key of SCREEN_KEYS) {
        expect(topics.some((topic) => topic.screens.includes(key))).toBe(true);
      }
    }
  });

  it("nests getting-started-advanced under getting-started", () => {
    expect(getTopic("ko", "getting-started-advanced")?.parent).toBe("getting-started");
  });

  it("getTopicForScreen resolves the topic that claims a screen key", () => {
    expect(getTopicForScreen("ko", "dashboard")?.id).toBe("getting-started");
    expect(getTopicForScreen("ko", "device/inspect")?.id).toBe("troubleshooting-basics");
  });
});
