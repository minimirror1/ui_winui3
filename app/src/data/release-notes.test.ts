import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/i18n/languages";
import {
  isNewerVersion,
  findReleaseNote,
  findReleaseNoteForAppVersion,
  latestReleaseNote,
  releaseNoteText,
  releaseNotes,
  versionsMatch,
  type ReleaseNoteText,
} from "./release-notes";

/**
 * Port of `ReleaseNotesCatalogTests.cs`. `tauri.conf.json` is read from disk (not statically
 * imported) so this stays outside the `src/` TS project (`tsconfig.json`'s `include`) without
 * breaking `pnpm typecheck`.
 */
function readTauriVersion(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tauriConfPath = path.resolve(here, "../../src-tauri/tauri.conf.json");
  const conf = JSON.parse(readFileSync(tauriConfPath, "utf-8")) as { version: string };
  return conf.version;
}

function parseVersionParts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10));
}

function compareVersions(a: string, b: string): number {
  const partsA = parseVersionParts(a);
  const partsB = parseVersionParts(b);
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

describe("release-notes catalog", () => {
  it("is ordered newest first", () => {
    for (let i = 1; i < releaseNotes.length; i++) {
      expect(
        compareVersions(releaseNotes[i - 1].version, releaseNotes[i].version),
        `${releaseNotes[i - 1].version} should come after ${releaseNotes[i].version}`,
      ).toBeGreaterThan(0);
    }
  });

  it("has no duplicate versions", () => {
    const versions = releaseNotes.map((note) => note.version);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("uses four-part versions and ISO dates", () => {
    for (const note of releaseNotes) {
      expect(note.version).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(note.displayVersion).toBe(`v${note.version}`);
    }
  });

  it("every note has a headline and non-empty items", () => {
    for (const note of releaseNotes) {
      expect(note.headline.ko.trim().length).toBeGreaterThan(0);
      expect(note.items.length).toBeGreaterThan(0);

      for (const item of note.items) {
        expect(item.icon.trim().length).toBeGreaterThan(0);
        expect(item.title.ko.trim().length).toBeGreaterThan(0);
        expect(item.body.ko.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("every headline, item title and body is written in ko, en and zh — and only those", () => {
    const texts = releaseNotes.flatMap((note): [string, ReleaseNoteText][] => [
      [`${note.version} headline`, note.headline],
      ...note.items.flatMap((item, i): [string, ReleaseNoteText][] => [
        [`${note.version} items[${i}].title`, item.title],
        [`${note.version} items[${i}].body`, item.body],
      ]),
    ]);
    expect(texts.length).toBeGreaterThan(0);
    for (const [where, text] of texts) {
      expect(Object.keys(text).sort(), where).toEqual([...SUPPORTED_LANGUAGES].sort());
      for (const lang of SUPPORTED_LANGUAGES) {
        expect(text[lang].trim(), `${where}.${lang}`).not.toBe("");
      }
      // A translation, not a copy: en has no Hangul, zh has Han characters and differs from ko/en.
      expect(text.en, `${where}.en`).not.toMatch(/[\uac00-\ud7a3]/);
      expect(text.zh, `${where}.zh`).toMatch(/[\u4e00-\u9fff]/);
      expect(text.zh, `${where}.zh`).not.toBe(text.ko);
      expect(text.zh, `${where}.zh`).not.toBe(text.en);
    }
  });

  it("keeps the numbers of the Korean original in every translation", () => {
    for (const note of releaseNotes) {
      for (const text of [note.headline, ...note.items.flatMap((item) => [item.title, item.body])]) {
        const numbers = (value: string) => (value.match(/\d+(\.\d+)*/g) ?? []).sort();
        expect(numbers(text.en), text.en).toEqual(numbers(text.ko));
        expect(numbers(text.zh), text.zh).toEqual(numbers(text.ko));
      }
    }
  });

  it("releaseNoteText picks the UI language and falls back to the Korean original", () => {
    const text = { ko: "한국어", en: "English", zh: "中文" };

    expect(releaseNoteText(text, "ko")).toBe("한국어");
    expect(releaseNoteText(text, "en")).toBe("English");
    expect(releaseNoteText(text, "zh")).toBe("中文");
    expect(releaseNoteText(text, "ja")).toBe("한국어");
    expect(releaseNoteText(text, "cimode")).toBe("한국어");
  });

  it("covers every released version in history", () => {
    const released = [
      "1.1.7.0",
      "1.1.7.1",
      "1.1.7.2",
      "1.1.8.0",
      "1.1.9.0",
      "1.1.9.1",
      "1.1.9.2",
      "1.1.10.0",
      "1.1.11.0",
      "1.1.14.0",
      "1.1.15.0",
      "1.1.16.0",
      "1.1.17.0",
      "1.1.17.1",
    ];

    for (const version of released) {
      expect(findReleaseNote(version), `${version} should have a release note`).toBeDefined();
    }
  });

  it("find returns undefined for an unknown or missing version", () => {
    // 1.1.12.0 and 1.1.13.0 were never actually released.
    expect(findReleaseNote("1.1.12.0")).toBeUndefined();
    expect(findReleaseNote(null)).toBeUndefined();
    expect(findReleaseNote(undefined)).toBeUndefined();
  });

  it("latest matches the app's version source (tauri.conf.json) — regression gate for missing notes", () => {
    const appVersion = readTauriVersion();
    expect(
      versionsMatch(appVersion, latestReleaseNote.version),
      `tauri.conf.json version "${appVersion}" has no matching release note at the top of the ` +
        `catalog (latest is "${latestReleaseNote.version}"). Add a release note when bumping the app version.`,
    ).toBe(true);
  });

  it("finds the release note matching the running app version", () => {
    const appVersion = readTauriVersion();
    expect(findReleaseNoteForAppVersion(appVersion)).toBe(latestReleaseNote);
  });
});

describe("isNewerVersion", () => {
  it("compares numeric parts, not strings", () => {
    expect(isNewerVersion("1.1.20", "1.1.19")).toBe(true);
    expect(isNewerVersion("1.1.10", "1.1.9")).toBe(true);
    expect(isNewerVersion("1.2.0", "1.1.99")).toBe(true);
    expect(isNewerVersion("1.1.20", "1.1.20")).toBe(false);
    expect(isNewerVersion("1.1.19", "1.1.20")).toBe(false);
    expect(isNewerVersion("1.1.20", "1.1")).toBe(true);
  });
});
