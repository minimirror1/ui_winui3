import { describe, expect, it } from "vitest";
import { renderTopic } from "./render";
import { getAllTopics } from "./loader";

describe("renderTopic — headings", () => {
  it("slugifies heading text and collects it in the headings list", () => {
    const { html, headings } = renderTopic("## 연결하기\n\nBody.", "ko");

    expect(html).toContain('<h2 id="연결하기">연결하기</h2>');
    expect(headings).toEqual([{ level: 2, text: "연결하기", id: "연결하기" }]);
  });

  it("uses an explicit {#id} instead of slugifying, and strips it from the rendered heading", () => {
    const { html, headings } = renderTopic("## 연결하기 {#connect-step}\n\nBody.", "ko");

    expect(html).toContain('<h2 id="connect-step">연결하기</h2>');
    expect(html).not.toContain("{#connect-step}");
    expect(headings[0].id).toBe("connect-step");
  });

  it("dedupes a repeated heading slug with -2", () => {
    const { headings } = renderTopic("## 설정\n\nA.\n\n## 설정\n\nB.", "ko");

    expect(headings.map((h) => h.id)).toEqual(["설정", "설정-2"]);
  });
});

describe("renderTopic — leading H1", () => {
  it("drops a leading H1 that matches the given title, and doesn't count it as a heading", () => {
    const { html, headings } = renderTopic("# 시작하기\n\nBody text.", "ko", "시작하기");

    expect(html).not.toMatch(/<h1[ >]/);
    expect(html).toContain("Body text.");
    expect(headings).toEqual([]);
  });

  it("demotes a leading H1 to h2 (keeping it, as a real heading) when it doesn't match the title", () => {
    const { html, headings } = renderTopic("# 다른 제목\n\nBody text.", "ko", "시작하기");

    expect(html).not.toMatch(/<h1[ >]/);
    expect(html).toContain('<h2 id="다른-제목">다른 제목</h2>');
    expect(headings).toEqual([{ level: 2, text: "다른 제목", id: "다른-제목" }]);
  });

  it("leaves a leading H1 untouched when no title is given", () => {
    const { html } = renderTopic("# 시작하기\n\nBody text.", "ko");

    expect(html).toContain("<h1>시작하기</h1>");
  });

  it("only treats the very first line as the duplicate title — a later H1 renders normally", () => {
    const { html } = renderTopic("Intro.\n\n# 시작하기\n\nMore.", "ko", "시작하기");

    expect(html).toContain("<h1>시작하기</h1>");
  });
});

describe("renderTopic — callouts", () => {
  it("renders NOTE/TIP/WARNING as an aside with the Korean label", () => {
    const { html } = renderTopic("> [!NOTE]\n> 참고 내용.", "ko");

    expect(html).toContain('class="manual-callout manual-callout-note"');
    expect(html).toContain("참고");
    expect(html).toContain("참고 내용.");
  });

  it("renders the same callout with the English label when lang is en", () => {
    const { html } = renderTopic("> [!TIP]\n> Helpful tip.", "en");

    expect(html).toContain('class="manual-callout manual-callout-tip"');
    expect(html).toContain(">Tip<");
  });

  it("shows the version in a SINCE callout", () => {
    const { html } = renderTopic("> [!SINCE 1.2.0]\n> New in this release.", "ko");

    expect(html).toContain("v1.2.0 이상");
    expect(html).toContain("New in this release.");
  });
});

describe("renderTopic — tables", () => {
  it("wraps the table in a horizontally-scrolling container", () => {
    const { html } = renderTopic("| A | B |\n| --- | --- |\n| 1 | 2 |", "ko");

    expect(html).toContain('<div class="manual-table-scroll">');
    expect(html).toContain("<table>");
  });
});

describe("renderTopic — manual: links", () => {
  it("renders a manual: link as an anchor with the data-manual-link attribute", () => {
    const { html } = renderTopic("[보기](manual:other-topic)", "ko");

    expect(html).toContain('data-manual-link="other-topic"');
    expect(html).not.toContain('data-manual-anchor');
  });

  it("includes data-manual-anchor when the link has a #anchor", () => {
    const { html } = renderTopic("[보기](manual:other-topic#some-heading)", "ko");

    expect(html).toContain('data-manual-link="other-topic"');
    expect(html).toContain('data-manual-anchor="some-heading"');
  });
});

describe("renderTopic — raw HTML", () => {
  it("escapes raw HTML instead of rendering it", () => {
    const { html } = renderTopic("<script>alert(1)</script>", "ko");

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("renderTopic — images", () => {
  it("adds an onerror fallback to the ko file for an en image path", () => {
    const { html } = renderTopic("![예시](/manual/en/example.svg)", "en");

    expect(html).toContain('src="/manual/en/example.svg"');
    expect(html).toContain("onerror=");
    expect(html).toContain("/manual/ko/example.svg");
  });

  it("does not add a fallback for a ko image path", () => {
    const { html } = renderTopic("![예시](/manual/ko/example.svg)", "ko");

    expect(html).toContain('src="/manual/ko/example.svg"');
    expect(html).not.toContain("onerror=");
  });
});

describe("renderTopic — list items don't start with a literal bullet-like glyph", () => {
  it("never renders <li> content starting with ●/○/■/◆/▲ (would double up with the list marker)", () => {
    for (const lang of ["ko", "en"] as const) {
      for (const topic of getAllTopics(lang)) {
        const { html } = renderTopic(topic.body, lang, topic.title);
        expect(html).not.toMatch(/<li>(?:<strong>)?[●○■◆▲]/);
      }
    }
  });

  it("shows the device-power lock-state badges as a table instead of a bulleted ● line", () => {
    for (const lang of ["ko", "en"] as const) {
      const topic = getAllTopics(lang).find((t) => t.id === "device-power")!;
      const { html } = renderTopic(topic.body, lang, topic.title);
      expect(html).toContain("●");
      expect(html).toMatch(/<table>[\s\S]*●[\s\S]*<\/table>/);
    }
  });
});

describe("renderTopic — guide blocks", () => {
  it("turns a ```guide block for a bundled guide into an empty slot for AnnotatedImage", () => {
    const { html } = renderTopic("Before.\n\n```guide\nid: server-wizard-store\n```\n\nAfter.", "ko");

    expect(html).toContain('<div class="manual-guide-slot" data-manual-guide="server-wizard-store"></div>');
    expect(html).not.toContain("<pre>");
    expect(html).toContain("After.");
  });

  it("renders a localized note (plus the error in dev) for an unknown guide instead of throwing", () => {
    const ko = renderTopic("```guide\nid: no-such-guide\n```", "ko").html;
    const en = renderTopic("```guide\nid: no-such-guide\n```", "en").html;

    expect(ko).toContain('<p class="manual-guide-missing" role="note">이 자리의 그림 안내를 불러오지 못했습니다.');
    expect(en).toContain("The illustrated guide for this spot could not be loaded.");
    expect(ko).toContain("no file manual/guides/no-such-guide.json");
    expect(ko).not.toContain("data-manual-guide");
  });

  it("leaves other fenced code blocks as code", () => {
    const { html } = renderTopic("```\nid: server-wizard-store\n```", "ko");

    expect(html).toContain("<pre><code>id: server-wizard-store");
    expect(html).not.toContain("data-manual-guide");
  });
});

describe("renderTopic — bold before Korean particle (emStrongMask flanking fix)", () => {
  // CommonMark: closing ** preceded by Unicode punct/symbol and followed directly by a
  // Hangul syllable is not right-flanking, so without the fix these all render as literal **.

  it("renders **foo)**이 — closing ** after ) before Hangul particle", () => {
    const { html } = renderTopic("**목록)**이 나옵니다.", "ko");
    expect(html).toContain("<strong>목록)</strong>이");
    expect(html).not.toContain("**");
  });

  it("renders **foo…**가 — closing ** after … (ellipsis) before Hangul particle", () => {
    const { html } = renderTopic("**중복: …**가 나옵니다.", "ko");
    expect(html).toContain("<strong>중복: …</strong>가");
    expect(html).not.toContain("**");
  });

  it("renders **—**로 — closing ** after — (em dash) before Hangul particle", () => {
    const { html } = renderTopic("값이 **—**로 표시됩니다.", "ko");
    expect(html).toContain("<strong>—</strong>로");
    expect(html).not.toContain("**");
  });

  it("renders **{주소}**와 — closing ** after } before Hangul particle", () => {
    const { html } = renderTopic("**{주소}**와 함께.", "ko");
    expect(html).toContain("<strong>{주소}</strong>와");
    expect(html).not.toContain("**");
  });

  it("renders **foo›bar)**에서 — closing ** after ) before Hangul particle", () => {
    const { html } = renderTopic("**파일 › 고급)**에서 선택.", "ko");
    expect(html).toContain("<strong>파일 › 고급)</strong>에서");
    expect(html).not.toContain("**");
  });

  it("does not affect **foo** followed by space — already works, must keep working", () => {
    const { html } = renderTopic("**설정** 화면", "ko");
    expect(html).toContain("<strong>설정</strong>");
    expect(html).not.toContain("**");
  });

  it("does not affect **foo**을 — closing ** after Hangul before Hangul particle", () => {
    const { html } = renderTopic("**설정**을 화면", "ko");
    expect(html).toContain("<strong>설정</strong>을");
    expect(html).not.toContain("**");
  });

  it("does not affect **Hangul text**을 — opening ** before Hangul", () => {
    const { html } = renderTopic("**이 PC 설정**을 보여줍니다.", "ko");
    expect(html).toContain("<strong>이 PC 설정</strong>을");
    expect(html).not.toContain("**");
  });

  it("renders adjacent bold+particle runs: **가**와 **나**를", () => {
    const { html } = renderTopic("**가**와 **나**를 선택.", "ko");
    expect(html).toContain("<strong>가</strong>와");
    expect(html).toContain("<strong>나</strong>를");
    expect(html).not.toContain("**");
  });

  it("renders bold with inline code inside: **`cmd`**를", () => {
    const { html } = renderTopic("**`cmd`**를 실행합니다.", "ko");
    expect(html).toContain("<strong><code>cmd</code></strong>를");
    expect(html).not.toContain("**");
  });

  it("leaves ** inside a code span literal: `2 ** 3`", () => {
    const { html } = renderTopic("`2 ** 3`", "ko");
    expect(html).toContain("<code>2 ** 3</code>");
    // The ** inside <code> is intentional; only check outside code
    const noCode = html.replace(/<code[^>]*>[\s\S]*?<\/code>/g, "");
    expect(noCode.replace(/<[^>]+>/g, "")).not.toContain("**");
  });

  it("leaves ** inside a fenced code block literal", () => {
    const { html } = renderTopic("```\npattern: a ** b\n```", "ko");
    expect(html).toContain("a ** b");
    const noCode = html.replace(/<pre[^>]*>[\s\S]*?<\/pre>/g, "");
    expect(noCode.replace(/<[^>]+>/g, "")).not.toContain("**");
  });

  it("does not break English bold — no Hangul involved, unchanged", () => {
    const { html } = renderTopic("**important** setting", "en");
    expect(html).toContain("<strong>important</strong>");
    expect(html).not.toContain("**");
  });
});

describe("renderTopic — real ko/en/zh corpus", () => {
  it("renders every topic in both languages without throwing, and drops its duplicate H1 title", () => {
    for (const lang of ["ko", "en", "zh"] as const) {
      for (const topic of getAllTopics(lang)) {
        const { html } = renderTopic(topic.body, lang, topic.title);
        expect(html).not.toMatch(/<h1[ >]/);
      }
    }
  });

  it("renders every ko, en and zh topic with no literal ** outside code blocks", () => {
    // CommonMark flanking-rule gap: a closing ** preceded by Unicode punct/symbol and
    // followed directly by a Hangul particle (or Han character) would stay literal before the emStrongMask fix.
    // This corpus test covers all topics, not just operating-hours.
    for (const lang of ["ko", "en", "zh"] as const) {
      for (const topic of getAllTopics(lang)) {
        const html = renderTopic(topic.body, lang, topic.title).html;
        // Strip <pre> and <code> blocks where ** is intentional (e.g. regex patterns,
        // code examples), then strip remaining tags and check the visible text.
        const noCode = html
          .replace(/<pre[^>]*>[\s\S]*?<\/pre>/g, "")
          .replace(/<code[^>]*>[\s\S]*?<\/code>/g, "");
        const text = noCode.replace(/<[^>]+>/g, "");
        expect(text, `topic ${topic.id} (${lang})`).not.toContain("**");
      }
    }
  });

  it("renders the largest topic in each language with callouts and lists, and no raw markdown leaks", () => {
    for (const lang of ["ko", "en", "zh"] as const) {
      const topics = getAllTopics(lang);
      const largest = topics.reduce((a, b) => (b.body.length > a.body.length ? b : a));
      const { html } = renderTopic(largest.body, lang, largest.title);

      expect(html).not.toContain("> [!");
      expect(html).not.toContain("{#");
      expect(html).not.toMatch(/<h1[ >]/);
      expect(html).toMatch(/manual-callout/);
      expect(html).toMatch(/<(ul|ol)>/);
      if (/^\s*\|.*\|\s*$/m.test(largest.body)) {
        expect(html).toContain('<div class="manual-table-scroll">');
      }
    }
  });
});
