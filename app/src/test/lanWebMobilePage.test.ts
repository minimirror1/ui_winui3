import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The LAN web page a phone gets from the PC (`acc-lan-web/mobile/`, compiled into the app). Routes and permissions
 * are covered in Rust; here are its words: every key the page asks for exists in ko/en/zh, the three languages
 * agree, Korean stays 합니다체, and the script carries no hard-coded Korean or outside URLs.
 */
const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri/crates/acc-lan-web/mobile");
const read = (file: string) => readFileSync(path.join(DIR, file), "utf-8");

type Table = Record<string, string>;
const STRINGS = (() => {
  const window: { ACC_STRINGS?: Record<"ko" | "en" | "zh", Table> } = {};
  new Function("window", read("strings.js"))(window);
  return window.ACC_STRINGS!;
})();
const APP = read("app.js");
// `{{ga}}` is a Korean subject particle (이/가) only Korean needs.
const vars = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).filter((v) => v !== "ga").sort();
// English alone needs a singular form (`_one`) for counts.
const base = (key: string) => key.replace(/_one$/, "");

describe("LAN web mobile strings", () => {
  it("has the same keys and placeholders in ko, en and zh", () => {
    const ko = Object.keys(STRINGS.ko).sort();
    for (const lang of ["en", "zh"] as const) {
      const keys = Object.keys(STRINGS[lang]).filter((k) => lang === "zh" || !k.endsWith("_one")).sort();
      expect(keys, lang).toEqual(ko);
      for (const key of keys) expect(vars(STRINGS[lang][key]), `${lang} ${key}`).toEqual(vars(STRINGS.ko[key]));
    }
    for (const key of Object.keys(STRINGS.en).filter((k) => k.endsWith("_one"))) expect(STRINGS.ko).toHaveProperty(base(key));
  });

  it("covers every admin key the page asks for", () => {
    const asked = [...APP.matchAll(/\bta\("([\w.]+)"/g)].map((m) => "web.admin." + m[1]);
    const plain = [...APP.matchAll(/\bt\("([\w.]+)"/g)].map((m) => "web." + m[1]);
    // A key ending in "." is the literal head of a built key (`"nav." + tab`); only whole keys are checked.
    const missing = [...new Set([...asked, ...plain])].filter((key) => !key.endsWith(".") && !(key in STRINGS.ko));
    expect(missing).toEqual([]);
    expect(asked.length).toBeGreaterThan(100);
  });

  it("keeps Korean in 합니다체", () => {
    const casual = /(해요|세요|돼요|예요|이에요|어요|아요)(?=[\s.!?,)]|$)/;
    expect(Object.entries(STRINGS.ko).filter(([, text]) => casual.test(text))).toEqual([]);
    // Same rule as ko.json (ko-speech-level.test.ts): any syllable + 요/죠 at a sentence end is 해요체
    // (catches irregular forms such as 멈춰요 / 달라요), except nouns like 필요 / 중요.
    const end = String.raw`(?=$|[\s.,!?)\]"'”’:;…])`;
    const informal = new RegExp(String.raw`([가-힣][요죠])${end}`, "gu");
    const nouns = new Set(["필요", "중요", "소요", "주요", "개요", "수요", "강요", "동요"]);
    const offenders = Object.entries(STRINGS.ko).filter(([, text]) =>
      [...text.matchAll(informal)].some((m) => !nouns.has(m[1])),
    );
    expect(offenders).toEqual([]);
    // Not vacuous: the page really speaks 합니다체.
    const formal = new RegExp(String.raw`(습니다|습니까|십시오|니다|니까)${end}`, "u");
    expect(Object.values(STRINGS.ko).filter((text) => formal.test(text)).length).toBeGreaterThan(100);
  });

  it("has no hard-coded Korean or outside URLs in the script", () => {
    const code = APP.split("\n")
      .filter((line) => !/^(\/\/|\/\*|\*)/.test(line.trim()))
      .join("\n")
      // Language names, the 이/가 particle and the default device name pattern are the only Hangul allowed.
      .replace(/"한국어"/g, "")
      .replace(/ga: "이"/g, "")
      .replace(/장치\|/g, "");
    expect(code.match(/[\uac00-\ud7a3]+/g) ?? []).toEqual([]);
    // Only built LAN addresses (`http://${ip}`) and the 192.168.x placeholder of the IP field.
    for (const file of ["app.js", "app.css", "index.html", "strings.js"]) {
      expect(read(file).match(/https?:\/\/(?!\$\{|192\.168\.)[\w.-]+/g) ?? [], file).toEqual([]);
    }
  });
});
