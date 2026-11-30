import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderTopic } from "./render";

/**
 * t19-c21b: troubleshooting.md lists several on-screen messages as a bullet list under the lead-in
 * ("Messages shown:" / "나오는 문장:" / "显示的文字："), never as one long " · "-joined run — and the
 * three languages keep the same lists per section.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LANGS = ["ko", "en", "zh"] as const;
const LEAD = { ko: /^나오는 문장[^:]*:/, en: /^Messages? shown[^:]*:/, zh: /^显示的文字[^：]*：/ };
const source = (lang: (typeof LANGS)[number]) => readFileSync(path.join(HERE, lang, "troubleshooting.md"), "utf8");

/** Per `##` section anchor: the item count of each message list ([] for a one-line message). */
function messageLists(lang: (typeof LANGS)[number]): Record<string, number[]> {
  const lines = source(lang).split("\n");
  const result: Record<string, number[]> = {};
  let section = "";
  lines.forEach((line, i) => {
    const heading = /^## .*\{#([^}]+)\}/.exec(line);
    if (heading) section = heading[1];
    if (!LEAD[lang].test(line)) return;
    const counts = (result[section] ??= []);
    if (line.replace(LEAD[lang], "").trim() !== "") return;
    let n = 0;
    for (let j = i + 2; lines[j]?.startsWith("- "); j++) n++;
    counts.push(n);
  });
  return result;
}

describe("troubleshooting manual — message lists (t19-c21b)", () => {
  it.each(LANGS)("%s: no lead-in line runs several messages together with ' · '", (lang) => {
    const runs = source(lang)
      .split("\n")
      .filter((line) => LEAD[lang].test(line) && line.replace(/\*\*[^*]*\*\*/g, "").includes(" · "));
    expect(runs).toEqual([]);
  });

  it("ko/en/zh have the same message lists, section by section", () => {
    const ko = messageLists("ko");
    expect(Object.values(ko).flat().length).toBeGreaterThanOrEqual(40);
    expect(messageLists("en")).toEqual(ko);
    expect(messageLists("zh")).toEqual(ko);
  });

  it.each(LANGS)("%s: the renderer turns a lead-in + bullets into a paragraph followed by a list", (lang) => {
    const md = source(lang);
    const section = md.slice(md.indexOf("{#시리얼-포트-사용-중}"), md.indexOf("{#시리얼-포트-사용-중-원인}"));
    const serial = renderTopic(section.slice(section.indexOf("\n")), lang).html;
    expect(serial).toMatch(/<\/p>\s*<ul>\s*<li><strong>/);
    expect((serial.match(/<li>/g) ?? []).length).toBe(4);
  });
});
