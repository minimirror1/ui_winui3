import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { foldText, highlightFragments, makeSnippet } from "./highlight";
import { highlightInElement } from "./domHighlight";

describe("foldText", () => {
  it("lowercases, strips accents and keeps Hangul composed", () => {
    expect(foldText("Café ÜBER")).toBe("cafe uber");
    expect(foldText("시간대".normalize("NFD"))).toBe("시간대");
  });
});

describe("highlightFragments", () => {
  it("marks every case/accent-insensitive occurrence, keeping the original text", () => {
    expect(highlightFragments("Café and CAFE", ["cafe"])).toEqual([
      { text: "Café", match: true },
      { text: " and ", match: false },
      { text: "CAFE", match: true },
    ]);
  });

  it("merges overlapping terms into one run", () => {
    expect(highlightFragments("시간대 설정", ["시간", "간대"])).toEqual([
      { text: "시간대", match: true },
      { text: " 설정", match: false },
    ]);
  });

  it("maps offsets back through decomposed (NFD) input", () => {
    const fragments = highlightFragments("résumé here", ["resume"]);
    expect(fragments).toEqual([
      { text: "résumé", match: true },
      { text: " here", match: false },
    ]);
  });

  it("returns the text unchanged when nothing matches", () => {
    expect(highlightFragments("plain", ["zzz"])).toEqual([{ text: "plain", match: false }]);
    expect(highlightFragments("plain", [])).toEqual([{ text: "plain", match: false }]);
  });

  it("keeps markup as literal text — rendering the fragments injects no elements", () => {
    const text = '<img src=x onerror="alert(1)"> 시간대 <b>bold</b>';
    const fragments = highlightFragments(text, ["시간대", "img"]);
    expect(fragments.map((f) => f.text).join("")).toBe(text);

    const { container } = render(
      <p>{fragments.map((f, i) => (f.match ? <mark key={i}>{f.text}</mark> : f.text))}</p>,
    );
    expect(container.querySelector("img, b")).toBeNull();
    expect(container.querySelectorAll("mark")).toHaveLength(2);
    expect(container.textContent).toBe(text);
  });
});

describe("makeSnippet", () => {
  it("cuts a window around the first match with ellipses on cut sides", () => {
    const text = `${"앞 문장 ".repeat(30)}여기에 시간대 설명이 있습니다 ${"뒤 문장 ".repeat(30)}`;
    const snippet = makeSnippet(text, ["시간대"], 60)!;

    expect(snippet.startsWith("…")).toBe(true);
    expect(snippet.endsWith("…")).toBe(true);
    expect(snippet).toContain("시간대");
  });

  it("returns null when no term occurs", () => {
    expect(makeSnippet("nothing here", ["zzz"])).toBeNull();
  });
});

describe("highlightInElement", () => {
  it("wraps matches in <mark> without parsing text as HTML, and unwraps them again", () => {
    const root = document.createElement("div");
    root.innerHTML = "<h2>국가·시간대</h2><p>&lt;script&gt;시간대&lt;/script&gt; 끝</p>";
    const before = root.innerHTML;

    const undo = highlightInElement(root, ["시간대"]);

    const marks = root.querySelectorAll("mark.manual-search-mark");
    expect(marks).toHaveLength(2);
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("p")!.textContent).toBe("<script>시간대</script> 끝");

    undo();
    expect(root.querySelector("mark")).toBeNull();
    expect(root.innerHTML).toBe(before);
  });
});
