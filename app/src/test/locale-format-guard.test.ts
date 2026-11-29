import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Source guard (q10-c8-3): one device-id style, one 24-hour date-time style, and Korean line breaking
 * from one global rule.
 *
 * - Device ids go through `intToPaddedId` (`01`), never a hand-rolled `padStart(3, …)` (`#001`).
 * - Dates go through `formatDateTime` (or another `hourCycle: "h23"` formatter): no `timeStyle`, which
 *   gives 「오전 10:15」 in Korean, and no `toLocale*String(…)` date call without `h23` on the line. A bare
 *   `.toLocaleString()` (number grouping, `12,345`) is allowed.
 * - `app.css` carries `:lang(ko) body { word-break: keep-all; overflow-wrap: break-word }`, so no component
 *   adds its own `break-keep`. Never `anywhere` on body (q10-c8-6): it shrinks every min-content width, so narrow
 *   grid/flex items split short tokens (the hours axis "24" became "2"/"4"); long-token boxes opt in themselves.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function productionSources(): string[] {
  return (readdirSync(SRC_DIR, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter(
      (entry) =>
        /\.tsx?$/.test(entry) &&
        !/\.test\.tsx?$/.test(entry) &&
        !entry.endsWith(".d.ts") &&
        !/(?:^|\/)test\//.test(entry),
    )
    .sort();
}

/** `file:line: text` for every production line `matches` flags. */
function offendingLines(matches: (line: string) => boolean): string[] {
  const hits: string[] = [];
  for (const file of productionSources()) {
    readFileSync(path.join(SRC_DIR, file), "utf-8")
      .split("\n")
      .forEach((line, index) => {
        if (matches(line)) {
          hits.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      });
  }
  return hits;
}

/** A `toLocaleString`/`toLocaleDateString`/`toLocaleTimeString` call that formats a date. */
function isDateLocaleCall(line: string): boolean {
  if (/\.toLocale(?:Date|Time)String\(/.test(line)) {
    return true;
  }
  // With arguments (a locale or options) or on a `Date` it is a date; bare `n.toLocaleString()` is a number.
  return /\.toLocaleString\((?!\))/.test(line) || /Date\([^)]*\)\.toLocaleString\(/.test(line);
}

describe("locale format guard", () => {
  it("never pads a device id to three digits by hand", () => {
    expect(offendingLines((line) => line.includes("padStart(3"))).toEqual([]);
  });

  it("never formats a date with timeStyle or a toLocale*String call without hourCycle h23", () => {
    expect(offendingLines((line) => /\btimeStyle\b/.test(line))).toEqual([]);
    expect(offendingLines((line) => isDateLocaleCall(line) && !line.includes("h23"))).toEqual([]);
  });

  it("the date-call matcher flags dates and leaves number grouping alone", () => {
    expect(isDateLocaleCall('new Date(at).toLocaleString("ko")')).toBe(true);
    expect(isDateLocaleCall("new Date(at).toLocaleString()")).toBe(true);
    expect(isDateLocaleCall("at.toLocaleTimeString()")).toBe(true);
    expect(isDateLocaleCall("{transferred.toLocaleString()}")).toBe(false);
  });

  it("keeps Korean words whole app-wide from app.css, with no per-component break-keep", () => {
    const css = readFileSync(path.join(SRC_DIR, "app.css"), "utf-8");
    const rule = /:lang\(ko\)\s+body\s*\{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toMatch(/word-break:\s*keep-all;/);
    // Long unspaced runs still wrap when they would overflow, without lowering min-content widths app-wide.
    expect(rule?.[1]).toMatch(/overflow-wrap:\s*break-word;/);
    expect(rule?.[1]).not.toMatch(/anywhere|break-all/);
    // Inside `@layer base`, so a utility can still override it.
    const layerStart = css.lastIndexOf("@layer base", rule?.index);
    expect(layerStart).toBeGreaterThanOrEqual(0);
    const between = css.slice(layerStart, rule?.index);
    expect(between.split("{").length).toBeGreaterThan(between.split("}").length);

    expect(offendingLines((line) => /\bbreak-keep\b/.test(line))).toEqual([]);
  });
});
