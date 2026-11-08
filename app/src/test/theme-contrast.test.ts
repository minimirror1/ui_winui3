import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Theme guards read from the real `app.css`, not from copies of its values:
 *
 * - the webview must be told the scheme (`color-scheme` per theme) and a native `<select>`'s
 *   `<option>`/`<optgroup>` must carry their own background/foreground pair — the Windows bug was a
 *   white OS popup holding near-white inherited option text;
 * - the text/surface token pairs that popups, hovered rows, selected rows, buttons, links and the
 *   status bar are built from must keep WCAG contrast (4.5:1 text, 3:1 for the focus/active
 *   indicator) — at rest and under `hover:opacity-90`, which composites the whole element, label
 *   included, over the page.
 *
 * `auditCss` and `contrast` are pure so the same checks run against the pre-fix CSS below, proving
 * they fail on it.
 */

type Theme = "light" | "dark";
const THEMES: Theme[] = ["light", "dark"];

const APP_CSS = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app.css"),
  "utf-8",
);

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function declarations(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const declaration of body.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon > 0) {
      map.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
  }
  return map;
}

/** Body of the first top-level rule with exactly this selector (no nested braces). */
function ruleBody(css: string, selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[}\\s;])${escaped}\\s*\\{([^{}]*)\\}`).exec(stripComments(css))?.[1];
}

/** `:root`'s tokens, with `.dark`'s on top for the dark theme — the same cascade the app has. */
function themeVars(css: string, theme: Theme): Map<string, string> {
  const vars = declarations(ruleBody(css, ":root") ?? "");
  if (theme === "dark") {
    for (const [name, value] of declarations(ruleBody(css, ".dark") ?? "")) {
      vars.set(name, value);
    }
  }
  return vars;
}

function substituteVars(value: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 10) {
    throw new Error(`var() cycle in "${value}"`);
  }
  return value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_match, name: string) => {
    const resolved = vars.get(name);
    if (resolved === undefined) {
      throw new Error(`${name} is not defined`);
    }
    return substituteVars(resolved, vars, depth + 1);
  });
}

function hslToRgba(h: number, s: number, l: number): Rgba {
  const sat = s / 100;
  const light = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255, a: 1 };
}

/** The color forms `app.css` uses: `hsl(h s% l%)`, `#rrggbb`, `rgb[a](r, g, b[, a])`. */
function parseColor(value: string, vars: Map<string, string>): Rgba {
  const text = substituteVars(value, vars).trim();
  const hsl = /^hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)$/.exec(text);
  if (hsl) {
    return hslToRgba(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]));
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgb = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) };
  }
  throw new Error(`"${value}" is not a color form app.css uses (got "${text}")`);
}

function over(front: Rgba, back: Rgba): Rgba {
  const a = front.a;
  return {
    r: front.r * a + back.r * (1 - a),
    g: front.g * a + back.g * (1 - a),
    b: front.b * a + back.b * (1 - a),
    a: 1,
  };
}

function luminance({ r, g, b }: Rgba): number {
  const channel = (value: number) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * WCAG 2.x contrast ratio of `fg` drawn over an opaque `bg`; a translucent `fg` is composited first.
 * With `opacity` < 1 (`hover:opacity-90`) the whole element — fill and label — is composited over
 * `behind`, the page, before the ratio is taken.
 */
function contrast(
  css: string,
  theme: Theme,
  fg: string,
  bg: string,
  { opacity = 1, behind = BACKGROUND }: { opacity?: number; behind?: string } = {},
): number {
  const vars = themeVars(css, theme);
  let back = parseColor(bg, vars);
  if (back.a < 1) {
    throw new Error(`${bg} is translucent, so its contrast depends on what is behind it`);
  }
  let front = over(parseColor(fg, vars), back);
  if (opacity < 1) {
    const page = parseColor(behind, vars);
    back = over({ ...back, a: opacity }, page);
    front = over({ ...front, a: opacity }, page);
  }
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_AA = 4.5;
const UI_AA = 3;

/** What the pre-fix `app.css` lacked, as a list of problems (empty = fine). */
function auditCss(css: string): string[] {
  const problems: string[] = [];

  const rootScheme = declarations(ruleBody(css, ":root") ?? "").get("color-scheme");
  if (rootScheme !== "light") {
    problems.push(`:root color-scheme is ${rootScheme ?? "unset"}, not light`);
  }
  const darkScheme = declarations(ruleBody(css, ".dark") ?? "").get("color-scheme");
  if (darkScheme !== "dark") {
    problems.push(`.dark color-scheme is ${darkScheme ?? "unset"}, not dark`);
  }

  const optionRule = /select\s+option\s*,\s*select\s+optgroup\s*\{([^{}]*)\}/.exec(stripComments(css))?.[1];
  const option = declarations(optionRule ?? "");
  const optionBg = option.get("background-color");
  const optionFg = option.get("color");
  if (optionRule === undefined || optionBg === undefined || optionFg === undefined) {
    problems.push("no `select option, select optgroup` rule with both background-color and color");
  } else {
    for (const theme of THEMES) {
      try {
        const ratio = contrast(css, theme, optionFg, optionBg);
        if (ratio < TEXT_AA) {
          problems.push(`option text is ${ratio.toFixed(2)}:1 in ${theme}`);
        }
      } catch (error) {
        problems.push(`option colors unresolved in ${theme}: ${(error as Error).message}`);
      }
    }
  }

  if (/outline\s*:\s*(none|0)\b/.test(stripComments(css))) {
    problems.push("app.css removes an outline (`outline: none|0`)");
  }

  return problems;
}

interface Pair {
  fg: string;
  bg: string;
  /** Where the pair shows up, for the failure message. */
  use: string;
  /** `hover:opacity-90` and the like: composite the element over the page at this opacity. */
  opacity?: number;
}

const FOREGROUND = "hsl(var(--foreground))";
const BACKGROUND = "hsl(var(--background))";
const MUTED = "hsl(var(--muted))";
const MUTED_FOREGROUND = "hsl(var(--muted-foreground))";
const PRIMARY = "hsl(var(--primary))";
const PRIMARY_FOREGROUND = "hsl(var(--primary-foreground))";
const DANGER = "var(--danger)";
const DANGER_FOREGROUND = "hsl(var(--danger-foreground))";
const STATUS_OFFLINE = "var(--status-offline)";
const HOVER_OPACITY = 0.9;

/**
 * Text on popup surfaces, hovered/selected rows, buttons, links and the status bar — must meet AA
 * in both themes. `HOVER_OPACITY` rows mirror `hover:opacity-90` in `ui/button.tsx` and `TitleBar.tsx`.
 */
const TEXT_PAIRS: Pair[] = [
  { fg: FOREGROUND, bg: BACKGROUND, use: "body, <option>, popup/dialog/menu surface" },
  { fg: FOREGROUND, bg: "hsl(var(--card))", use: "card panel" },
  { fg: FOREGROUND, bg: MUTED, use: "hovered / selected row, active suggestion" },
  { fg: MUTED_FOREGROUND, bg: BACKGROUND, use: "secondary text on a popup" },
  { fg: MUTED_FOREGROUND, bg: MUTED, use: "secondary text on a hovered / selected row" },
  { fg: "var(--conn-critical)", bg: BACKGROUND, use: "inline field error" },
  { fg: PRIMARY_FOREGROUND, bg: PRIMARY, use: "default Button label, version chip, selected nav / list row" },
  {
    fg: PRIMARY_FOREGROUND,
    bg: PRIMARY,
    opacity: HOVER_OPACITY,
    use: "default Button label, version chip under hover:opacity-90",
  },
  { fg: DANGER_FOREGROUND, bg: DANGER, use: "danger Button label (Stop All, motion STOP, delete)" },
  {
    fg: DANGER_FOREGROUND,
    bg: DANGER,
    opacity: HOVER_OPACITY,
    use: "danger Button label under hover:opacity-90",
  },
  { fg: PRIMARY, bg: BACKGROUND, use: "link text (manual, release notes)" },
  { fg: PRIMARY, bg: MUTED, use: "link text on a --muted fill (callout, table head)" },
  { fg: DANGER, bg: BACKGROUND, use: "error / Power ON text in --danger" },
  { fg: STATUS_OFFLINE, bg: BACKGROUND, use: "status bar text while disconnected" },
  { fg: STATUS_OFFLINE, bg: MUTED, use: "status bar text on its trigger's hover fill" },
  { fg: "#ffffff", bg: "var(--titlebar-close-hover)", use: "Close button glyph on hover" },
  { fg: FOREGROUND, bg: "var(--titlebar-caption-hover)", use: "Minimize / Maximize glyph on hover" },
];

/** Focus ring / active-row outline (`--primary`) and the switch thumb against what they sit on. */
const INDICATOR_PAIRS: Pair[] = [
  { fg: PRIMARY, bg: BACKGROUND, use: "focus ring on the page / a popup" },
  { fg: PRIMARY, bg: MUTED, use: "active suggestion outline on its --muted fill" },
  { fg: "#ffffff", bg: PRIMARY, use: "Switch thumb on a checked track" },
];

describe("app.css: color-scheme and native <option> colors", () => {
  it("declares the scheme per theme and a paired option/optgroup color", () => {
    expect(auditCss(APP_CSS)).toEqual([]);
  });

  it("pins the option pair to the same tokens as every other popup surface", () => {
    const rule = /select\s+option\s*,\s*select\s+optgroup\s*\{([^{}]*)\}/.exec(stripComments(APP_CSS))?.[1];
    const option = declarations(rule ?? "");
    expect(option.get("background-color")).toBe(BACKGROUND);
    expect(option.get("color")).toBe(FOREGROUND);
  });

  it("is rejected for the pre-fix stylesheet (no scheme, no option rule)", () => {
    const preFix = `
      :root { --background: 0 0% 100%; --foreground: 240 10% 4%; }
      .dark { --background: 240 10% 4%; --foreground: 0 0% 98%; }
      body { background-color: hsl(var(--background)); color: hsl(var(--foreground)); }
    `;
    expect(auditCss(preFix)).toEqual([
      ":root color-scheme is unset, not light",
      ".dark color-scheme is unset, not dark",
      "no `select option, select optgroup` rule with both background-color and color",
    ]);
  });

  it("is rejected when the option pair is transparent, inherited, or unreadable", () => {
    const base = `
      :root { color-scheme: light; --background: 0 0% 100%; --foreground: 240 10% 4%; }
      .dark { color-scheme: dark; --background: 240 10% 4%; --foreground: 0 0% 98%; }
    `;
    const transparent = `${base} select option, select optgroup { background-color: transparent; color: hsl(var(--foreground)); }`;
    expect(auditCss(transparent).join("\n")).toMatch(/unresolved/);

    const sameAsSurface = `${base} select option, select optgroup { background-color: hsl(var(--foreground)); color: hsl(var(--foreground)); }`;
    expect(auditCss(sameAsSurface).join("\n")).toMatch(/option text is 1\.00:1/);
  });

  it("rejects an outline removed in CSS", () => {
    expect(auditCss(`${APP_CSS}\nbutton { outline: none; }`)).toContain("app.css removes an outline (`outline: none|0`)");
  });
});

describe("theme tokens: text pairs on popups, buttons, links, status bar and hovered/selected rows", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));
  const ratio = (theme: Theme, pair: Pair) =>
    contrast(APP_CSS, theme, pair.fg, pair.bg, { opacity: pair.opacity });

  it.each(cases(TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("catches the pre-fix light --muted-foreground (4.22:1 on --muted)", () => {
    const preFix = `:root { --muted: 240 6% 94%; --muted-foreground: 240 4% 46%; }`;
    expect(contrast(preFix, "light", MUTED_FOREGROUND, MUTED)).toBeLessThan(TEXT_AA);
  });

  it("catches the pre-fix primary, danger and offline pairs", () => {
    const preFix = `:root {
      --background: 0 0% 100%; --primary: 217 91% 60%; --primary-foreground: 0 0% 100%;
      --danger: #f87171; --status-offline: #808080;
    }`;
    const ratios = {
      buttonLabel: contrast(preFix, "light", PRIMARY_FOREGROUND, PRIMARY),
      link: contrast(preFix, "light", PRIMARY, BACKGROUND),
      dangerLabel: contrast(preFix, "light", PRIMARY_FOREGROUND, DANGER),
      dangerText: contrast(preFix, "light", DANGER, BACKGROUND),
      offline: contrast(preFix, "light", STATUS_OFFLINE, BACKGROUND),
    };
    for (const [name, value] of Object.entries(ratios)) {
      expect(value, name).toBeLessThan(TEXT_AA);
    }
  });

  it("composites hover:opacity-90 over the page: a blue that passes at rest can still fail on hover", () => {
    const css = `:root { --background: 0 0% 100%; --primary: 221 83% 53%; --primary-foreground: 0 0% 100%; }`;
    expect(contrast(css, "light", PRIMARY_FOREGROUND, PRIMARY)).toBeGreaterThanOrEqual(TEXT_AA);
    expect(contrast(css, "light", PRIMARY_FOREGROUND, PRIMARY, { opacity: HOVER_OPACITY })).toBeLessThan(
      TEXT_AA,
    );
  });
});
