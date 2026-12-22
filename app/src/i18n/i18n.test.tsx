import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import enJson from "./en.json";
import koJson from "./ko.json";
import zhJson from "./zh.json";
import i18n, { localeTag, readStoredLanguage, SUPPORTED_LANGUAGES, toManualLanguage } from "./index";

const LOCALES = { ko: koJson, en: enJson, zh: zhJson } as Record<string, Record<string, string>>;

function Probe() {
  const { t } = useTranslation();
  return <span>{t("Nav_Settings")}</span>;
}

describe("i18n language switch", () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("renders Korean by default and switches to English on changeLanguage", async () => {
    render(<Probe />);
    expect(screen.getByText("설정")).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage("en");
    });
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("switches to Simplified Chinese and remembers it in localStorage", async () => {
    render(<Probe />);

    await act(async () => {
      await i18n.changeLanguage("zh");
    });
    expect(screen.getByText("设置")).toBeInTheDocument();
    expect(localStorage.getItem("acc:language")).toBe("zh");
    expect(readStoredLanguage()).toBe("zh");
  });

  it("reads an unknown stored language as Korean", () => {
    localStorage.setItem("acc:language", "fr");
    expect(readStoredLanguage()).toBe("ko");
  });
});

describe("language codes", () => {
  it("maps zh to the zh-CN locale tag and passes other tags through", () => {
    expect(localeTag("zh")).toBe("zh-CN");
    expect(localeTag("ko")).toBe("ko");
    expect(localeTag("en")).toBe("en");
    expect(localeTag("en-US")).toBe("en-US");
  });

  it("reads the manual in the UI language (Korean for anything unknown)", () => {
    expect(toManualLanguage("ko")).toBe("ko");
    expect(toManualLanguage("en")).toBe("en");
    expect(toManualLanguage("zh")).toBe("zh");
    expect(toManualLanguage("fr")).toBe("ko");
  });
});

describe("i18n <html lang> (WCAG 3.1.1)", () => {
  it("matches the active language at init and follows changeLanguage", async () => {
    const original = i18n.language;
    try {
      expect(document.documentElement.lang).toBe(original === "zh" ? "zh-CN" : original);

      await act(async () => {
        await i18n.changeLanguage("en");
      });
      expect(document.documentElement.lang).toBe("en");

      await act(async () => {
        await i18n.changeLanguage("zh");
      });
      expect(document.documentElement.lang).toBe("zh-CN");

      await act(async () => {
        await i18n.changeLanguage("ko");
      });
      expect(document.documentElement.lang).toBe("ko");
    } finally {
      await act(async () => {
        await i18n.changeLanguage(original);
      });
    }
  });
});

describe("i18n key parity", () => {
  it("has a resource file for every supported language", () => {
    expect(Object.keys(LOCALES).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
  });

  it("keeps the ko.json, en.json and zh.json key sets identical", () => {
    const koKeys = Object.keys(koJson).sort();
    for (const [lang, json] of Object.entries(LOCALES)) {
      const keys = Object.keys(json).sort();
      const missing = koKeys.filter((key) => !keys.includes(key));
      const extra = keys.filter((key) => !koKeys.includes(key));
      expect({ lang, missing, extra }).toEqual({ lang, missing: [], extra: [] });
    }
  });

  it("gives every string the same {{placeholders}} in every language", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\{([^}]+)\}\}/g)].map((match) => match[1]).sort();
    const mismatched = Object.keys(enJson).filter((key) =>
      Object.values(LOCALES).some((json) => placeholders(json[key]).join() !== placeholders(LOCALES.en[key]).join()),
    );
    expect(mismatched).toEqual([]);
  });

  it("leaves no Korean in zh.json except the Korean language name", () => {
    const zh = zhJson as Record<string, string>;
    const withHangul = Object.keys(zh).filter((key) => key !== "Language_Korean" && /\p{Script=Hangul}/u.test(zh[key]));
    expect(withHangul).toEqual([]);
  });

  it("names every language natively in every language", () => {
    for (const json of Object.values(LOCALES)) {
      expect([json.Language_Korean, json.Language_English, json.Language_Chinese]).toEqual(["한국어", "English", "中文 (简体)"]);
    }
  });

  it("translates every ko value that is not just proper nouns, units or placeholders", () => {
    // Terms Korean operators read as-is; anything else identical to en.json is an untranslated label.
    // min / ref_position / max are MT_ST.TXT's own column names (the value fields' labels).
    const KEEP = /\b(?:OK|COM|CRC|ID|PC|MB|ms|HH|MM|PING|XBee|DigiMesh|English|X-API-Key|Bearer|min|ref_position|max)\b/g;
    const ko = koJson as Record<string, string>;
    const en = enJson as Record<string, string>;
    const untranslated = Object.keys(ko).filter(
      (key) =>
        ko[key] === en[key] &&
        /[A-Za-z]/.test(ko[key].replace(/\{\{\w+\}\}|\$t\([^)]*\)/g, "").replace(KEEP, "")),
    );
    expect(untranslated).toEqual([]);
  });

  it("gives each Update_* string the same {{placeholders}} in both languages", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
    const ko = koJson as Record<string, string>;
    const en = enJson as Record<string, string>;
    const keys = Object.keys(ko).filter((key) => key.startsWith("Update_"));

    expect(keys.length).toBeGreaterThan(30);
    for (const key of keys) {
      expect(placeholders(ko[key]), key).toEqual(placeholders(en[key]));
    }
  });
});
