import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import ko from "@/i18n/ko.json";
import { getAllTopics, SCREEN_KEYS } from "./loader";
import { screenKeyForPath } from "./useCurrentScreenKey";

/**
 * Drift guard: the manual names screens and quotes UI labels; both must still exist in the app.
 * Companion to the out-of-repo `manual-drift-check.sh` routine, which reports commit-level drift.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..");
const read = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");

function constArray(rel: string, name: string): string[] {
  const match = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(read(rel));
  if (!match) throw new Error(`${rel}: no \`const ${name} = [...]\``);
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const APP_PATHS = new Set([...read("App.tsx").matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]));
const SETUP_SECTIONS = constArray("routes/setup/SetupPage.tsx", "SECTIONS");
const DIAGNOSTICS_SECTIONS = constArray("routes/diagnostics/DiagnosticsPage.tsx", "SECTIONS");
const DEVICE_TABS = constArray("routes/device-detail/DeviceDetailPage.tsx", "TABS");

/** The `<Route path>` a screen key lives on and a concrete URL for it, or a reason it has none. */
function resolveScreen(key: string): { route: string; url: string } | string {
  const [head, sub] = key.split("/");
  if (sub === undefined) return { route: `/${head}`, url: `/${head}` };
  const pages: Record<string, [string, string[], (s: string) => string]> = {
    setup: ["/setup/:section", SETUP_SECTIONS, (s) => `/setup/${s}`],
    diagnostics: ["/diagnostics/:section", DIAGNOSTICS_SECTIONS, (s) => `/diagnostics/${s}`],
    device: ["/devices/:deviceId", DEVICE_TABS, (s) => `/devices/dev-1?tab=${s}`],
  };
  const page = pages[head];
  if (!page) return `no page is known for "${head}/…"`;
  const [route, subs, url] = page;
  return subs.includes(sub) ? { route, url: url(sub) } : `"${sub}" is not one of ${route}'s tabs (${subs.join(", ")})`;
}

describe("manual screens: frontmatter", () => {
  const keys = new Set<string>([...SCREEN_KEYS, ...getAllTopics("ko").flatMap((t) => t.screens)]);

  it.each([...keys])("%s is a real route and F1 on it maps back to the same key", (key) => {
    const resolved = resolveScreen(key);
    if (typeof resolved === "string") throw new Error(`screen key "${key}": ${resolved}`);
    expect(APP_PATHS, `App.tsx has no <Route path="${resolved.route}">`).toContain(resolved.route);
    const [pathname, query = ""] = resolved.url.split("?");
    expect(screenKeyForPath(pathname, query ? `?${query}` : "")).toBe(key);
  });
});

/**
 * 「…」 quotes in the ko manual that are not UI strings — search inputs the reader is told to type.
 * Keep this short; a stale UI label belongs in the manual fix, not here.
 */
const QUOTE_ALLOWLIST = [
  "일본", // server-wizard-new-store guide: example country search input
  "japan", // server-wizard-new-store guide: example country code search input
  "미국", // time-zone-search guide: example zone search input
  "도쿄", // time-zone-search guide: example city search input
];

/** ko.json values with `{{placeholder}}` written as `…`, the way the manual elides them. */
const KO_VALUES = Object.values(ko as Record<string, string>).map((v) => v.replace(/\{\{[^}]+\}\}/g, "…"));

function koManualQuotes(): { quote: string; file: string }[] {
  const out: { quote: string; file: string }[] = [];
  const collect = (file: string, text: string) => {
    for (const m of text.matchAll(/「([^」]+)」/g)) out.push({ quote: m[1], file });
  };
  for (const name of readdirSync(path.join(HERE, "ko")).filter((f) => f.endsWith(".md"))) {
    collect(`ko/${name}`, readFileSync(path.join(HERE, "ko", name), "utf8"));
  }
  // Guide JSON carries ko step/label text that renders inside the manual too.
  for (const name of readdirSync(path.join(HERE, "guides")).filter((f) => f.endsWith(".json"))) {
    const koText: string[] = [];
    JSON.parse(readFileSync(path.join(HERE, "guides", name), "utf8"), (key, value: unknown) => {
      if (key === "ko" && typeof value === "string") koText.push(value);
      return value;
    });
    collect(`guides/${name}`, koText.join("\n"));
  }
  return out;
}

describe("manual quotes: 「…」 labels", () => {
  it("every quoted label in the ko manual still exists in ko.json", () => {
    const stale = koManualQuotes()
      .filter(({ quote }) => !QUOTE_ALLOWLIST.includes(quote))
      .filter(({ quote }) => !KO_VALUES.some((v) => v.includes(quote)))
      .map(({ quote, file }) => `${file}: 「${quote}」`);
    expect(stale).toEqual([]);
  });

  it("keeps the allowlist free of entries that are real UI strings or no longer quoted", () => {
    const quoted = new Set(koManualQuotes().map((q) => q.quote));
    for (const entry of QUOTE_ALLOWLIST) {
      expect(quoted, `「${entry}」 is no longer quoted — drop it`).toContain(entry);
      expect(KO_VALUES.some((v) => v.includes(entry)), `「${entry}」 is in ko.json — drop it`).toBe(false);
    }
  });
});
