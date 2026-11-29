import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { useTranslation } from "react-i18next";
import enJson from "./en.json";
import koJson from "./ko.json";
import i18n from "./index";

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
});

describe("i18n <html lang> (WCAG 3.1.1)", () => {
  it("matches the active language at init and follows changeLanguage", async () => {
    const original = i18n.language;
    try {
      expect(document.documentElement.lang).toBe(original);

      await act(async () => {
        await i18n.changeLanguage("en");
      });
      expect(document.documentElement.lang).toBe("en");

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
  it("keeps ko.json and en.json key sets identical", () => {
    const koKeys = Object.keys(koJson).sort();
    const enKeys = Object.keys(enJson).sort();

    const onlyInKo = koKeys.filter((key) => !enKeys.includes(key));
    const onlyInEn = enKeys.filter((key) => !koKeys.includes(key));

    expect({ onlyInKo, onlyInEn }).toEqual({ onlyInKo: [], onlyInEn: [] });
  });

  it("translates every ko value that is not just proper nouns, units or placeholders", () => {
    // Terms Korean operators read as-is; anything else identical to en.json is an untranslated label.
    const KEEP = /\b(?:COM|CRC|ID|PC|MB|ms|HH|MM|XBee|DigiMesh|English|X-API-Key|Bearer)\b/g;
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
