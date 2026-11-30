import { describe, expect, it } from "vitest";
import { buildKeywordEntries, groupKeywords, OTHER_GROUP_LABEL, type KeywordEntry } from "./keywordIndex";

function entry(keyword: string): KeywordEntry {
  return { keyword, topicId: "t", topicTitle: keyword };
}

describe("groupKeywords", () => {
  it("sorts 가나다 and groups ㄱ/ㄴ/ㅍ by initial consonant, Latin keywords after Hangul", () => {
    const groups = groupKeywords(["펌웨어", "가상", "나", "API"].map(entry), "ko");

    expect(groups.map((g) => g.label)).toEqual(["ㄱ", "ㄴ", "ㅍ", "A"]);
    expect(groups.flatMap((g) => g.entries.map((e) => e.keyword))).toEqual(["가상", "나", "펌웨어", "API"]);
  });

  it("buckets a keyword with no Hangul/Latin first character under OTHER_GROUP_LABEL, sorted last", () => {
    const groups = groupKeywords(["가", "123"].map(entry), "ko");

    expect(groups.map((g) => g.label)).toEqual(["ㄱ", OTHER_GROUP_LABEL]);
  });

  it("buckets zh Han keywords by pinyin initial, together with Latin keywords of the same letter", () => {
    const groups = groupKeywords(["设备", "串口", "继电器", "API", "安全锁定", "自动锁定", "固件", "123"].map(entry), "zh");

    expect(groups.map((g) => [g.label, g.entries.map((e) => e.keyword)])).toEqual([
      ["A", ["安全锁定", "API"]],
      ["C", ["串口"]],
      ["G", ["固件"]],
      ["J", ["继电器"]],
      ["S", ["设备"]],
      ["Z", ["自动锁定"]],
      [OTHER_GROUP_LABEL, ["123"]],
    ]);
  });
});

describe("buildKeywordEntries — real zh topics", () => {
  it("has no Han keyword left in the Other bucket", () => {
    const groups = groupKeywords(buildKeywordEntries("zh"), "zh");
    const other = groups.find((g) => g.label === OTHER_GROUP_LABEL)?.entries ?? [];

    expect(groups.length).toBeGreaterThan(10);
    expect(other.filter((e) => /\p{Script=Han}/u.test(e.keyword))).toEqual([]);
  });
});

describe("buildKeywordEntries — real ko topics", () => {
  it("includes the explicit anchor from a 'word#anchor' keyword", () => {
    const entries = buildKeywordEntries("ko");
    const apiKey = entries.find((e) => e.keyword === "API 키");

    expect(apiKey).toMatchObject({ topicId: "server-setup", anchor: "api-키" });
  });

  it("includes a plain keyword with no anchor", () => {
    const entries = buildKeywordEntries("ko");
    const esc = entries.find((e) => e.keyword === "Esc" && e.topicId === "stop-all");

    expect(esc).toMatchObject({ topicId: "stop-all", anchor: undefined });
  });

  it("has at least 40 keyword entries, each group internally sorted 가나다", () => {
    const entries = buildKeywordEntries("ko");
    expect(entries.length).toBeGreaterThanOrEqual(40);

    const groups = groupKeywords(entries, "ko");
    const collator = new Intl.Collator("ko");
    for (const group of groups) {
      for (let i = 1; i < group.entries.length; i += 1) {
        expect(collator.compare(group.entries[i - 1].keyword, group.entries[i].keyword)).toBeLessThanOrEqual(0);
      }
    }
  });
});
