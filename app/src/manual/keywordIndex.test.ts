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
});

describe("buildKeywordEntries — real ko topics", () => {
  it("includes the explicit anchor from a 'word#anchor' keyword", () => {
    const entries = buildKeywordEntries("ko");
    const connect = entries.find((e) => e.keyword === "연결");

    expect(connect).toMatchObject({ topicId: "getting-started", anchor: "connect-step" });
  });

  it("includes a plain keyword with no anchor", () => {
    const entries = buildKeywordEntries("ko");
    const factoryReset = entries.find((e) => e.keyword === "출고초기화");

    expect(factoryReset).toMatchObject({ topicId: "troubleshooting-basics", anchor: undefined });
  });
});
