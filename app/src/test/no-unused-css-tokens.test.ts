import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * q10-c6-3: every custom property `app.css` defines has a real consumer, and every `@theme inline`
 * colour mapping is used as a utility. A token is live when production source (non-test `.ts`/`.tsx`,
 * e.g. `var(--x)` in a class or style, `"--x"` as a style key) or an `app.css` rule outside the token
 * blocks references it, or when a live token's value aliases it (`--tone-active: var(--status-running)`).
 * Tests do not count as consumers — `theme-contrast.test.ts` reads values, it does not paint anything.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Tokens kept without a consumer. Each needs a reason; a stale entry (now consumed or gone) fails. */
const ALLOWLIST: Record<string, string> = {};

const COLOR_PREFIX =
  "(?:text|bg|border(?:-[xytrblse])?|ring|outline|fill|stroke|from|via|to|divide|placeholder|decoration|shadow|accent|caret)";

const THEME_BLOCK = /@theme[^{]*\{[^}]*\}/g;
const TOKEN_BLOCK = /(?::root|\.dark)\s*\{[^}]*\}/g;

function referenced(text: string, name: string, prefix = ""): boolean {
  return new RegExp(`${prefix}${name}(?![\\w-])`).test(text);
}

/** Pure, so the rule self-check below can run it on a sample. */
function unusedTokens(appCss: string, productionSource: string): string[] {
  const css = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const themes = (css.match(THEME_BLOCK) ?? []).join("\n");
  const withoutThemes = css.replace(THEME_BLOCK, "");
  const rules = withoutThemes.replace(TOKEN_BLOCK, "");

  const values = new Map<string, string[]>();
  for (const block of withoutThemes.match(TOKEN_BLOCK) ?? []) {
    for (const [, name, value] of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      values.set(name, [...(values.get(name) ?? []), value]);
    }
  }

  const live = new Set(
    [...values.keys()].filter(
      (name) =>
        referenced(productionSource, name) ||
        referenced(rules, name, "var\\(") ||
        referenced(themes, name, "var\\("),
    ),
  );
  for (const name of live) {
    // Set iteration visits entries added during the loop, so this closes over alias chains.
    for (const value of values.get(name) ?? []) {
      for (const [, alias] of value.matchAll(/var\((--[\w-]+)/g)) {
        if (values.has(alias)) live.add(alias);
      }
    }
  }
  return [...values.keys()].filter((name) => !live.has(name)).sort();
}

/** `--color-x` mappings in `@theme inline` that no `text-x`/`bg-x`/`hover:border-x`/… uses. */
function unusedColorMappings(appCss: string, productionSource: string): string[] {
  const themes = (appCss.replace(/\/\*[\s\S]*?\*\//g, "").match(THEME_BLOCK) ?? []).join("\n");
  return [...themes.matchAll(/--color-([\w-]+)\s*:/g)]
    .map(([, name]) => name)
    .filter((name) => !referenced(productionSource, name, `\\b${COLOR_PREFIX}-`));
}

function productionSource(): string {
  return (readdirSync(SRC_DIR, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter((entry) => /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !entry.startsWith("test/"))
    .map((entry) => readFileSync(path.join(SRC_DIR, entry), "utf-8"))
    .join("\n");
}

describe("app.css custom properties", () => {
  const appCss = readFileSync(path.join(SRC_DIR, "app.css"), "utf-8");
  const source = productionSource();

  it("defines no token without a consumer (outside the allowlist)", () => {
    const unused = unusedTokens(appCss, source);
    expect(unused.filter((name) => !(name in ALLOWLIST))).toEqual([]);
    expect(Object.keys(ALLOWLIST).filter((name) => !unused.includes(name))).toEqual([]);
  });

  it("maps only colours that utilities use", () => {
    expect(unusedColorMappings(appCss, source)).toEqual([]);
  });

  it("uses the mapped utility instead of the arbitrary [hsl(var(--x))] form", () => {
    const mapped = [...appCss.matchAll(/--color-([\w-]+)\s*:\s*hsl\(var\(--([\w-]+)\)\)/g)].map(([, , token]) => token);
    expect(mapped).toContain("muted-foreground");
    const arbitrary = new RegExp(`-\\[hsl\\(var\\(--(?:${mapped.join("|")})\\)\\)\\]`, "g");
    expect(source.match(arbitrary) ?? []).toEqual([]);
  });

  it("flags a dead token and keeps one reached through an alias (rule self-check)", () => {
    const css = `@theme inline { --color-a: hsl(var(--a)); }
      :root { --a: 0 0% 0%; --b: var(--c); --c: #fff; --dead: #000; /* --gone: #111; */ }
      .dark { --dead: #111; --d: red; }
      body { color: var(--d); }`;
    expect(unusedTokens(css, `style={{ color: "var(--b)" }}`)).toEqual(["--dead"]);
    expect(unusedColorMappings(css, `className="hover:bg-a/40"`)).toEqual([]);
    expect(unusedColorMappings(css, `className="bg-ab"`)).toEqual(["a"]);
  });
});
