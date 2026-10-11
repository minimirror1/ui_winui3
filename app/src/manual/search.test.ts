import { describe, expect, it } from "vitest";
import { searchManual } from "./search";
import { getTopic } from "./loader";
import { renderTopic } from "./render";

describe("searchManual", () => {
  it("returns nothing for an empty query", () => {
    expect(searchManual("ko", "   ")).toEqual([]);
  });

  it("prefix-matches a partial English word", () => {
    const hits = searchManual("en", "seri");

    expect(hits.some((hit) => hit.id.startsWith("serial-"))).toBe(true);
  });

  it("fuzzy-matches a typo against a serial-* topic", () => {
    const hits = searchManual("en", "seriel").slice(0, 5);

    expect(hits.some((hit) => hit.id.startsWith("serial-"))).toBe(true);
  });

  it("matches a partial Korean word via shared character bigrams", () => {
    const hits = searchManual("ko", "초기");

    expect(hits.some((hit) => hit.id === "server-traffic" || hit.id === "serial-monitor")).toBe(true);
  });

  it("expands the synonym '끊김' to find the FAQ's connection-drop topic", () => {
    const hits = searchManual("ko", "끊김").slice(0, 5);

    expect(hits.some((hit) => hit.id === "faq")).toBe(true);
  });

  it("'API 키' surfaces the store/server setup topic near the top", () => {
    const hits = searchManual("ko", "API 키").slice(0, 3);

    expect(hits.some((hit) => hit.id === "server-setup")).toBe(true);
  });

  it("'relay' (English) surfaces device-power via the ko 릴레이/relay synonym group", () => {
    const hits = searchManual("ko", "relay").slice(0, 3);

    expect(hits.some((hit) => hit.id === "device-power")).toBe(true);
  });

  it("'estop' and 'emergency stop' surface stop-all near the top via the 전체 정지 synonym group", () => {
    for (const query of ["estop", "emergency stop"]) {
      const hits = searchManual("ko", query).slice(0, 3);
      expect(hits.some((hit) => hit.id === "stop-all")).toBe(true);
    }
  });

  it("'serial' (English) surfaces a serial topic near the top via the 시리얼/serial synonym group", () => {
    const hits = searchManual("ko", "serial").slice(0, 3);

    expect(hits.some((hit) => hit.id === "serial-connection" || hit.id === "serial-monitor")).toBe(true);
  });

  it("'dashboard' (English) surfaces the 현황 topic near the top via the 현황/dashboard synonym group", () => {
    const hits = searchManual("ko", "dashboard").slice(0, 3);

    expect(hits.some((hit) => hit.id === "dashboard")).toBe(true);
  });

  it("resolves a matched heading anchor and the topic's summary as the snippet", () => {
    const topic = getTopic("ko", "getting-started")!;
    const headingIds = new Set(renderTopic(topic.body, "ko").headings.map((h) => h.id));

    const hits = searchManual("ko", "제목 줄");
    const hit = hits.find((h) => h.id === "getting-started");

    expect(hit?.anchor).toBeDefined();
    expect(headingIds.has(hit!.anchor!)).toBe(true);
    expect(hit?.snippet).toBe(topic.summary);
  });
});
