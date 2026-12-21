import { describe, expect, it } from "vitest";
import {
  SCREEN_KEYS,
  getAllTopics,
  getTopic,
  getTopicForScreen,
  parseTopic,
  validateAnchors,
  validateHeadingParity,
  type Topic,
} from "./loader";
import type { ManualLanguage } from "@/i18n";
import type { Frontmatter } from "./frontmatter";
import { renderTopic } from "./render";
import { releaseNotes, versionsMatch } from "../data/release-notes";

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

function topic(overrides: Partial<Topic>): Topic {
  return {
    id: "a",
    title: "A",
    section: "setup",
    order: 10,
    summary: "s",
    keywords: [],
    screens: [],
    body: "",
    ...overrides,
  };
}

describe("validateAnchors", () => {
  it("throws when a keyword anchor doesn't match a heading in its own topic", () => {
    const topics = new Map([["a", topic({ keywords: [{ word: "x", anchor: "missing" }] })]]);
    const headings = new Map([["a", new Set(["present"])]]);

    expect(() => validateAnchors(topics, headings, "ko")).toThrow(/keyword "x" anchor "#missing"/);
  });

  it("passes when a keyword anchor matches a heading in its own topic", () => {
    const topics = new Map([["a", topic({ keywords: [{ word: "x", anchor: "present" }] })]]);
    const headings = new Map([["a", new Set(["present"])]]);

    expect(() => validateAnchors(topics, headings, "ko")).not.toThrow();
  });

  it("throws when a manual: link points to a topic that doesn't exist", () => {
    const topics = new Map([["a", topic({ body: "[x](manual:missing)" })]]);
    const headings = new Map([["a", new Set<string>()]]);

    expect(() => validateAnchors(topics, headings, "ko")).toThrow(/unknown topic "missing"/);
  });

  it("throws when a manual: link's #anchor doesn't match a heading in the target topic", () => {
    const topics = new Map([
      ["a", topic({ body: "[x](manual:b#missing)" })],
      ["b", topic({ id: "b" })],
    ]);
    const headings = new Map([
      ["a", new Set<string>()],
      ["b", new Set(["present"])],
    ]);

    expect(() => validateAnchors(topics, headings, "ko")).toThrow(/does not match a heading in "b"/);
  });

  it("throws when a same-topic ](#anchor) link doesn't match a heading in its own topic", () => {
    const topics = new Map([
      ["a", topic({ body: "[x](#missing)" })],
      ["b", topic({ id: "b" })],
    ]);
    // "missing" exists in the *other* topic only — a same-topic link must not resolve there.
    const headings = new Map([
      ["a", new Set(["present"])],
      ["b", new Set(["missing"])],
    ]);

    expect(() => validateAnchors(topics, headings, "ko")).toThrow(
      /topic "a": link "#missing" does not match a heading in this topic/,
    );
  });

  it("passes when a same-topic ](#anchor) link matches a heading in its own topic", () => {
    const topics = new Map([["a", topic({ body: "[x](#present)" })]]);
    const headings = new Map([["a", new Set(["present"])]]);

    expect(() => validateAnchors(topics, headings, "ko")).not.toThrow();
  });

  it("passes when a manual: link (with or without an anchor) resolves", () => {
    const topics = new Map([
      ["a", topic({ body: "[x](manual:b#present) and [y](manual:b)" })],
      ["b", topic({ id: "b" })],
    ]);
    const headings = new Map([
      ["a", new Set<string>()],
      ["b", new Set(["present"])],
    ]);

    expect(() => validateAnchors(topics, headings, "ko")).not.toThrow();
  });
});

describe("validateHeadingParity", () => {
  it("throws when ko/en heading anchor sets differ for a topic", () => {
    const ko = new Map([["a", new Set(["x", "y"])]]);
    const en = new Map([["a", new Set(["x"])]]);

    expect(() => validateHeadingParity(ko, en, ["a"])).toThrow(/heading anchors differ/);
    expect(() => validateHeadingParity(ko, en, ["a"], "zh")).toThrow(/between ko \(y\) and zh \(\)/);
  });

  it("passes when ko/en heading anchor sets match, regardless of order", () => {
    const ko = new Map([["a", new Set(["x", "y"])]]);
    const en = new Map([["a", new Set(["y", "x"])]]);

    expect(() => validateHeadingParity(ko, en, ["a"])).not.toThrow();
  });
});

describe("the real ko/en/zh topic set", () => {
  it("loads the same 19 topic ids for ko, en and zh", () => {
    expect(getAllTopics("ko")).toHaveLength(19);
    for (const lang of ["en", "zh"] as const) {
      expect(getAllTopics(lang).map((t) => t.id).sort()).toEqual(getAllTopics("ko").map((t) => t.id).sort());
    }
  });

  it("keeps section/parent/order/since/screens and keyword anchors identical between ko, en and zh", () => {
    for (const koTopic of getAllTopics("ko")) {
      for (const lang of ["en", "zh"] as const) {
        const other = getTopic(lang, koTopic.id)!;
        expect(other.section).toBe(koTopic.section);
        expect(other.parent).toBe(koTopic.parent);
        expect(other.order).toBe(koTopic.order);
        expect(other.since).toBe(koTopic.since);
        expect(other.screens).toEqual(koTopic.screens);
      }
      const zhTopic = getTopic("zh", koTopic.id)!;
      expect(zhTopic.keywords.map((k) => k.anchor), koTopic.id).toEqual(koTopic.keywords.map((k) => k.anchor));
    }
  });

  it("translates every zh topic: a Chinese title and no Hangul outside anchors and link targets", () => {
    for (const topic of getAllTopics("zh")) {
      expect(topic.title, topic.id).toMatch(/\p{Script=Han}/u);
      const prose = topic.body.replace(/\{#[^}]+\}/g, "").replace(/\]\((?:manual:[^)\s]*|#[^)\s]*)\)/g, "]()");
      expect(prose, topic.id).not.toMatch(/\p{Script=Hangul}/u);
    }
  });

  it("covers every screen key in every language", () => {
    for (const lang of ["ko", "en", "zh"] as const) {
      const topics = getAllTopics(lang);
      for (const key of SCREEN_KEYS) {
        expect(topics.some((topic) => topic.screens.includes(key))).toBe(true);
      }
    }
  });

  it("nests device-power/device-files/device-inspect under device-detail, and stop-all under getting-started", () => {
    for (const lang of ["ko", "en", "zh"] as const) {
      expect(getTopic(lang, "device-power")?.parent).toBe("device-detail");
      expect(getTopic(lang, "device-files")?.parent).toBe("device-detail");
      expect(getTopic(lang, "device-inspect")?.parent).toBe("device-detail");
      expect(getTopic(lang, "stop-all")?.parent).toBe("getting-started");
      expect(getTopic(lang, "advanced-settings")?.parent).toBe("diagnostics-status");
    }
  });

  it("getTopicForScreen resolves the topic that claims a screen key", () => {
    expect(getTopicForScreen("ko", "dashboard")?.id).toBe("dashboard");
    expect(getTopicForScreen("ko", "device/inspect")?.id).toBe("device-inspect");
    expect(getTopicForScreen("en", "setup/server")?.id).toBe("server-setup");
    expect(getTopicForScreen("zh", "device/power")?.id).toBe("device-power");
    expect(getTopicForScreen("ko", "setup/wallpaper")?.id).toBe("wallpaper");
  });

  it("every keyword anchor and manual: link resolves, in every language", () => {
    for (const lang of ["ko", "en", "zh"] as const) {
      const topics = new Map(getAllTopics(lang).map((t) => [t.id, t]));
      const headings = new Map(
        getAllTopics(lang).map((t) => [t.id, new Set(renderTopic(t.body, lang).headings.map((h) => h.id))]),
      );
      expect(() => validateAnchors(topics, headings, lang)).not.toThrow();
    }
  });

  it("every `since:` frontmatter and `> [!SINCE x.y.z]` callout names a version in the release notes", () => {
    const callout = /^ {0,3}>[ \t]?\[!SINCE[ \t]+(\d+\.\d+\.\d+)\]/gm;
    const used = new Map<string, string[]>();
    for (const lang of ["ko", "en", "zh"] as const) {
      for (const t of getAllTopics(lang)) {
        const versions = [t.since, ...[...t.body.matchAll(callout)].map((m) => m[1])];
        for (const version of versions) {
          if (version) {
            used.set(version, [...(used.get(version) ?? []), `${lang}/${t.id}`]);
          }
        }
      }
    }

    // Guard against the scan silently matching nothing.
    expect(used.size).toBeGreaterThan(0);
    for (const [version, where] of used) {
      expect(
        releaseNotes.some((note) => versionsMatch(version, note.version)),
        `manual version "${version}" (${where.join(", ")}) has no entry in data/release-notes.ts`,
      ).toBe(true);
    }
  });

  it("ko/en/zh heading anchors are identical per topic, in the same order", () => {
    const headingsFor = (lang: ManualLanguage) =>
      new Map(getAllTopics(lang).map((t) => [t.id, renderTopic(t.body, lang).headings.map((h) => h.id)]));
    const koHeadings = headingsFor("ko");
    for (const lang of ["en", "zh"] as const) {
      const otherHeadings = headingsFor(lang);
      const asSets = (headings: Map<string, string[]>) => new Map([...headings].map(([id, h]) => [id, new Set(h)]));
      expect(() => validateHeadingParity(asSets(koHeadings), asSets(otherHeadings), koHeadings.keys(), lang)).not.toThrow();
      if (lang === "zh") {
        for (const [id, anchors] of koHeadings) {
          expect(otherHeadings.get(id), id).toEqual(anchors);
        }
      }
    }
  });

  it("the app-settings topic documents updates in both languages", () => {
    for (const lang of ["ko", "en"] as const) {
      const topic = getTopic(lang, "app-settings")!;
      const headings = new Set(renderTopic(topic.body, lang).headings.map((h) => h.id));
      for (const anchor of ["업데이트", "자동-확인", "필수-업데이트", "설정-안-됨", "안전-모드", "설정-백업"]) {
        expect(headings.has(anchor), `${lang}: #${anchor}`).toBe(true);
      }
    }
  });
});
