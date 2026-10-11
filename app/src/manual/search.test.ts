import { describe, expect, it } from "vitest";
import { searchManual } from "./search";

describe("searchManual", () => {
  it("returns nothing for an empty query", () => {
    expect(searchManual("ko", "   ")).toEqual([]);
  });

  it("prefix-matches a partial English word", () => {
    const hits = searchManual("ko", "ser");

    expect(hits.some((hit) => hit.id === "getting-started-advanced")).toBe(true);
  });

  it("fuzzy-matches a typo against an indexed keyword", () => {
    const hits = searchManual("ko", "seriel");

    expect(hits.some((hit) => hit.id === "getting-started-advanced")).toBe(true);
  });

  it("expands a synonym ('끊김') to find a topic whose text says '응답 없음'", () => {
    const hits = searchManual("ko", "끊김");

    expect(hits.some((hit) => hit.id === "troubleshooting-basics")).toBe(true);
  });

  it("matches a partial Korean word via shared character bigrams", () => {
    const hits = searchManual("ko", "초기");

    expect(hits.some((hit) => hit.id === "troubleshooting-basics")).toBe(true);
  });

  it("resolves the matched heading anchor and a snippet", () => {
    const hits = searchManual("ko", "연결하기");
    const hit = hits.find((h) => h.id === "getting-started");

    expect(hit?.anchor).toBe("connect-step");
    expect(hit?.snippet).toBe("장치를 연결하고 처음 설정을 마칩니다.");
  });
});
