import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * q10-c6-2: font sizes come from the named scale documented in `app.css` (`text-2xs` plus Tailwind's
 * xs/sm/base/lg…), never an arbitrary `text-[11px]`/`text-[0.8rem]`.
 */

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARBITRARY_FONT_SIZE = /\btext-\[\d+(?:\.\d+)?(?:px|rem|em)\]/g;

function sourceFiles(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[])
    .map((entry) => entry.split(path.sep).join("/"))
    .filter((entry) => /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) && !entry.endsWith(".d.ts"))
    .sort();
}

describe("typography scale", () => {
  it("defines text-2xs (11px on a 16px line) in app.css @theme", () => {
    const css = readFileSync(path.join(SRC_DIR, "app.css"), "utf-8");
    const theme = css.match(/@theme\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(theme).toMatch(/--text-2xs:\s*0\.6875rem;/);
    expect(theme).toMatch(/--text-2xs--line-height:\s*1rem;/);
  });

  it("uses no arbitrary text-[Npx] font sizes in production source", () => {
    const files = sourceFiles(SRC_DIR);
    expect(files.length).toBeGreaterThan(100);
    const hits = files.flatMap((rel) =>
      [...readFileSync(path.join(SRC_DIR, rel), "utf-8").matchAll(ARBITRARY_FONT_SIZE)].map(
        (match) => `${rel}: ${match[0]}`,
      ),
    );
    expect(hits).toEqual([]);
  });

  it("matches the arbitrary sizes it is meant to catch (rule self-check)", () => {
    const sample = 'a="text-[11px] text-[13px] text-[0.8rem] text-xs text-2xs text-[hsl(var(--x))]"';
    expect(sample.match(ARBITRARY_FONT_SIZE)).toEqual(["text-[11px]", "text-[13px]", "text-[0.8rem]"]);
  });
});
