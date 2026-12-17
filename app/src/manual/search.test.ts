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

  it("resolves a matched heading anchor and its heading text", () => {
    const topic = getTopic("ko", "getting-started")!;
    const headingIds = new Set(renderTopic(topic.body, "ko").headings.map((h) => h.id));

    const hits = searchManual("ko", "제목 줄");
    const hit = hits.find((h) => h.id === "getting-started");

    expect(hit?.anchor).toBeDefined();
    expect(headingIds.has(hit!.anchor!)).toBe(true);
    expect(hit?.heading).toBe("제목 줄");
  });

  it("ranks a title match above a keyword match above a heading match above body text", () => {
    // 운영시간 is in operating-hours' title; 시간 alone is in many keywords, headings and bodies.
    const hits = searchManual("ko", "시간");
    expect(hits[0].id).toBe("operating-hours");

    const scores = new Map(hits.map((hit) => [hit.id, hit.score]));
    // app-settings has the 시간대 keyword (no 시간 in its title); faq only mentions 시간 in body/headings.
    expect(scores.get("operating-hours")!).toBeGreaterThan(scores.get("app-settings")!);
    expect(scores.get("app-settings")!).toBeGreaterThan(scores.get("advanced-settings") ?? 0);
  });

  it("a keyword equal to the whole query jumps to the keyword's section", () => {
    expect(searchManual("en", "update")[0]).toMatchObject({ id: "app-settings", anchor: "업데이트" });
    expect(searchManual("ko", "시간대")[0]).toMatchObject({ id: "app-settings", anchor: "국가시간대" });
  });

  it("matches Korean by word prefix and by a syllable still being typed", () => {
    const full = searchManual("ko", "시간대")[0];
    expect(full.terms).toContain("시간대");

    // 「시간」 is a prefix of 시간대.
    expect(searchManual("ko", "시간").some((hit) => hit.id === "app-settings")).toBe(true);
    // 「시가」 is how 「시간」 looks mid-composition — it still finds 시간/시간대 and reports what matched.
    const partial = searchManual("ko", "시가").find((hit) => hit.id === "app-settings");
    expect(partial?.terms).toContain("시간");
  });

  it("normalizes case, accents and NFD input", () => {
    const plain = searchManual("en", "update").map((hit) => hit.id);

    expect(searchManual("en", "ÜPDATE").map((hit) => hit.id)).toEqual(plain);
    expect(searchManual("en", "u\u0308pdate".normalize("NFD")).map((hit) => hit.id)).toEqual(plain);
    expect(searchManual("ko", "시간대".normalize("NFD"))[0].id).toBe("app-settings");
  });

  it("an English query finds the Korean manual through the synonym table", () => {
    const hit = searchManual("ko", "timezone")[0];

    expect(hit).toMatchObject({ id: "app-settings", viaOtherLang: false });
    expect(hit.terms).toContain("시간대");
  });

  it("falls back to the other language's manual, mapped to the same topic and section here", () => {
    // Only the en manual says "Cut Power"; the hit still opens the ko topic.
    const hits = searchManual("ko", "cut power");

    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.viaOtherLang)).toBe(true);
    expect(hits[0].id).toBe("device-power");
    expect(hits[0].title).toBe(getTopic("ko", "device-power")!.title);
    expect(hits[0].terms).toEqual([]);
  });

  it("builds the snippet around the first match", () => {
    const hit = searchManual("ko", "안전 잠금").find((h) => h.id === "faq")!;

    expect(hit.snippet).toMatch(/안전 잠금/);
    expect(hit.snippet.length).toBeLessThanOrEqual(115);
  });

  it("finds nothing for gibberish", () => {
    expect(searchManual("ko", "xyzzyq")).toEqual([]);
  });

  it("indexes a guide block as its step texts, not its id line", () => {
    const hits = searchManual("ko", "밑줄 친");

    expect(hits.map((hit) => [hit.id, hit.anchor])).toEqual([["server-setup", "등록-마법사"]]);
    expect(hits[0].snippet).toContain("밑줄 친 「찾는 매장이 없습니까? 새 매장 만들기」");
    expect(hits[0].snippet).not.toContain("server-wizard-store");
  });
});

describe("searchManual — Chinese (zh)", () => {
  it("indexes the zh guide step texts (not the English ones) under the guide's section", () => {
    const hits = searchManual("zh", "带下划线");

    expect(hits.map((hit) => [hit.id, hit.anchor])).toEqual([["server-setup", "등록-마법사"]]);
    expect(hits[0].snippet).toContain("带下划线的“找不到要找的门店？创建新门店”");
    expect(hits[0].viaOtherLang).toBeFalsy();
  });

  it("'串口' finds the serial topics first, by substring inside unspaced Chinese text", () => {
    const hits = searchManual("zh", "串口");

    expect(hits.slice(0, 2).map((hit) => hit.id).sort()).toEqual(["serial-connection", "serial-monitor"]);
    expect(hits.every((hit) => !hit.viaOtherLang)).toBe(true);
    expect(hits[0].terms).toEqual(["串口"]);
  });

  it("'继电器' finds the power tab and the relay-lock troubleshooting entry", () => {
    const hits = searchManual("zh", "继电器");

    expect(hits[0].id).toBe("device-power");
    expect(hits.some((hit) => hit.id === "troubleshooting" && hit.anchor === "전원-잠금-거부")).toBe(true);
    expect(hits.every((hit) => !hit.viaOtherLang)).toBe(true);
  });

  it("'固件更新' / '更新固件' match 固件 and 更新 apart when the text never has them side by side", () => {
    for (const query of ["固件更新", "更新固件"]) {
      const hits = searchManual("zh", query);

      expect(hits.length).toBeGreaterThan(0);
      expect(hits.every((hit) => !hit.viaOtherLang)).toBe(true);
      expect(hits[0].terms).toEqual(expect.arrayContaining(["固件", "更新"]));
    }
  });

  it("keeps a contiguous Han match whole — no two-character pieces when the phrase itself is found", () => {
    const hit = searchManual("zh", "全部停止")[0];

    expect(hit.id).toBe("stop-all");
    expect(hit.terms).toEqual(["全部停止"]);
  });

  it("an error sentence typed in Chinese jumps to its troubleshooting entry", () => {
    const hit = searchManual("zh", "端口被其他程序占用")[0];

    expect(hit).toMatchObject({ id: "troubleshooting", anchor: "시리얼-포트-사용-중", viaOtherLang: false });
  });

  it("falls back to the English manual for a query only English has, mapped to the zh topic", () => {
    const hits = searchManual("zh", "cut power");

    expect(hits[0]).toMatchObject({ id: "device-power", viaOtherLang: true });
    expect(hits[0].title).toBe(getTopic("zh", "device-power")!.title);
  });
});
