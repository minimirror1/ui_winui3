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

// Windows checkouts (core.autocrlf=true) give CRLF; the helpers below match LF-only selectors.
const APP_CSS = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app.css"),
  "utf-8",
).replace(/\r\n?/g, "\n");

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

/** The color forms `app.css` uses: `hsl(h s% l%)`, `#rrggbb`, `rgb[a](r, g, b[, a])`, `rgb(r g b / a)`. */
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
  const rgbSlash = /^rgb\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\/\s*([\d.]+)\s*\)$/.exec(text);
  if (rgbSlash) {
    return { r: Number(rgbSlash[1]), g: Number(rgbSlash[2]), b: Number(rgbSlash[3]), a: Number(rgbSlash[4]) };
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
  {
    opacity = 1,
    behind = BACKGROUND,
    under,
  }: { opacity?: number; behind?: string; under?: string } = {},
): number {
  const vars = themeVars(css, theme);
  let back = parseColor(bg, vars);
  if (back.a < 1) {
    if (under === undefined) {
      throw new Error(`${bg} is translucent, so its contrast depends on what is behind it`);
    }
    // A translucent fill (diff-row highlight, dark unlock track) over the opaque surface `under`.
    back = over(back, parseColor(under, vars));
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

  // The one allowed removal: a dialog's programmatically focused tabindex=-1 title, never a Tab stop
  // (t19-c14b; Chromium paints its UA outline there after a keyboard-triggered open).
  const withoutDialogTitle = stripComments(css).replace(
    /\[role="dialog"\] \[tabindex="-1"\]:focus-visible\s*\{\s*outline:\s*none;\s*\}/,
    "",
  );
  if (/outline\s*:\s*(none|0)\b/.test(withoutDialogTitle)) {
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
  /** The opaque surface beneath a translucent `bg`. */
  under?: string;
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
const SWITCH_OFF = "hsl(var(--switch-off))";
const RING = "hsl(var(--ring))";
const RING_HALO = "hsl(var(--ring-halo))";
const PAGE_CANVAS = "hsl(var(--canvas))";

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

/** Focus ring + halo, active-row outline (`--primary`), and the switch track/thumb against what they sit on. */
const INDICATOR_PAIRS: Pair[] = [
  { fg: PRIMARY, bg: BACKGROUND, use: "focus ring on the page / a popup" },
  { fg: PRIMARY, bg: MUTED, use: "active suggestion outline on its --muted fill" },
  { fg: "#ffffff", bg: PRIMARY, use: "Switch thumb on a checked track" },
  // q10-c4-3: the switch off track and the global focus ring (--ring outline around a --ring-halo band).
  { fg: SWITCH_OFF, bg: BACKGROUND, use: "Switch off track on the page / a card" },
  { fg: SWITCH_OFF, bg: MUTED, use: "Switch off track on a --muted row" },
  { fg: "#ffffff", bg: SWITCH_OFF, use: "Switch thumb on the off track" },
  { fg: RING, bg: RING_HALO, use: "focus ring on its halo" },
  { fg: RING, bg: BACKGROUND, use: "focus ring outer edge on the page / a card" },
  { fg: RING, bg: MUTED, use: "focus ring outer edge on a --muted surface" },
  { fg: RING_HALO, bg: PRIMARY, use: "focus halo against a filled primary Button / selected row" },
  { fg: RING_HALO, bg: DANGER, use: "focus halo against a filled danger Button" },
  // t19-c12b: the halo follows the surface — --canvas on the page, --card / --background on raised panels.
  { fg: RING, bg: PAGE_CANVAS, use: "focus ring on its halo / outer edge on the page canvas" },
  { fg: RING, bg: "hsl(var(--card))", use: "focus ring on its halo inside a card" },
  { fg: PAGE_CANVAS, bg: PRIMARY, use: "canvas halo against a filled primary Button" },
  { fg: PAGE_CANVAS, bg: DANGER, use: "canvas halo against a filled danger Button" },
  { fg: "hsl(var(--card))", bg: PRIMARY, use: "card halo against a filled primary Button" },
  { fg: "hsl(var(--card))", bg: DANGER, use: "card halo against a filled danger Button" },
];

describe("app.css: focus halo follows the surface (t19-c12b)", () => {
  const css = () => stripComments(APP_CSS);

  it("the page halo is --canvas, not the card-coloured --background", () => {
    expect(css()).toMatch(/--ring-halo:\s*var\(--canvas\);/);
  });

  it("cards and dialog / popup panels re-point the halo to their own fill", () => {
    expect(css()).toMatch(/\.bg-card\s*\{\s*--ring-halo:\s*var\(--card\);\s*\}/);
    expect(css()).toMatch(/\.bg-background\s*\{\s*--ring-halo:\s*var\(--background\);\s*\}/);
  });

  it("a focused card itself takes its parent's halo, so no card-coloured band shows on the canvas", () => {
    expect(css()).toMatch(
      /\.bg-card:focus-visible\s*,\s*\.bg-background:focus-visible\s*\{\s*--ring-halo:\s*inherit;\s*\}/,
    );
  });
});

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
    contrast(APP_CSS, theme, pair.fg, pair.bg, { opacity: pair.opacity, under: pair.under });

  it.each(cases(TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("catches the pre-fix switch off track (--border, 1.27:1) and a bare --primary ring on a primary fill", () => {
    for (const theme of THEMES) {
      expect(contrast(APP_CSS, theme, "hsl(var(--border))", BACKGROUND), theme).toBeLessThan(UI_AA);
      // Why the halo exists: without it the ring touches the fill it has to stand out from.
      expect(contrast(APP_CSS, theme, RING, PRIMARY), theme).toBeLessThan(UI_AA);
    }
    // The white thumb vanished on the light --border track (dark's near-black track was fine).
    expect(contrast(APP_CSS, "light", "#ffffff", "hsl(var(--border))")).toBeLessThan(UI_AA);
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

const CARD = "hsl(var(--card))";

/**
 * Status / accent colors used as TEXT (or as the label on a status fill), q10-c3-1. The light
 * values used to be the WinUI brights (1.7–2.1:1 on white); light now has darker variants and
 * `.dark` keeps the bright hex. Each pair names the call site it stands for.
 */
const STATUS_TEXT_PAIRS: Pair[] = [
  { fg: "var(--conn-neutral)", bg: CARD, use: "PowerTab locked relay badge word (boolToRelayLockBrush)" },
  { fg: "var(--conn-success)", bg: CARD, use: "PowerTab unlocked badge (boolToRelayLockBrush)" },
  { fg: "var(--relay-unlocked-text)", bg: CARD, use: "PowerTab unlocked title" },
  { fg: "var(--relay-primary-text)", bg: CARD, use: "PowerTab locked title" },
  { fg: "var(--conn-success-fg)", bg: BACKGROUND, use: "success text (wizard, toasts, serial Live, send results)" },
  { fg: "var(--conn-success-fg)", bg: MUTED, use: "success text on a --muted fill" },
  { fg: "var(--conn-success-fg)", bg: "var(--conn-success-bg)", use: "wizard chips" },
  { fg: "var(--conn-caution-fg)", bg: CARD, use: "DeviceCard no-file / MissingDeviceCard retry line" },
  { fg: "var(--conn-caution-fg)", bg: "var(--conn-caution-bg)", use: "caution banner text" },
  { fg: "var(--ops-match)", bg: BACKGROUND, use: "CompareDialog match count, DeviceChip mark, ServerPane saved badge (neutral since q10-c4-4)" },
  { fg: "var(--ops-diff)", bg: BACKGROUND, use: "CompareDialog diff count, DeviceChip mark" },
  { fg: "var(--ops-error)", bg: BACKGROUND, use: "CompareDialog error count, DeviceChip mark" },
  {
    fg: "var(--ops-diff)",
    bg: "var(--ops-diff-highlight)",
    under: BACKGROUND,
    use: "CompareDialog differing day values on the highlighted row",
  },
  { fg: "var(--ops-diff-muted)", bg: BACKGROUND, use: "CompareDialog matching day values" },
  { fg: "var(--ops-status-badge-fg)", bg: "var(--ops-match)", use: "CompareDialog / DevicePane match badge label" },
  { fg: "var(--ops-status-badge-fg)", bg: "var(--ops-diff)", use: "CompareDialog / DevicePane diff badge label" },
  { fg: "var(--ops-status-badge-fg)", bg: "var(--ops-error)", use: "CompareDialog / DevicePane error badge label" },
  { fg: "var(--ops-server-chip-fg)", bg: "var(--ops-server-chip-bg)", use: "ServerPane SERVER caption chip" },
  { fg: "var(--ops-device-chip-fg)", bg: "var(--ops-device-chip-bg)", use: "DevicePane DEVICE caption chip" },
  { fg: "var(--slide-lock-hint)", bg: "var(--slide-lock-track-bg)", use: "SlideToUnlock locked hint" },
  {
    fg: "var(--slide-unlock-hint)",
    bg: "var(--slide-unlock-track-bg)",
    under: CARD,
    use: "SlideToUnlock unlocked hint",
  },
  { fg: MUTED_FOREGROUND, bg: CARD, use: "offline DeviceCard / MissingDeviceCard status word (no opacity)" },
];

/** The same status colors as non-text indicators: card stripe, progress fill, dots, icons, thumb. */
const STATUS_INDICATOR_PAIRS: Pair[] = [
  { fg: "var(--conn-connected)", bg: BACKGROUND, use: "wizard connected dot" },
  { fg: "var(--conn-success)", bg: CARD, use: "PowerTab lock icon border when unlocked" },
  { fg: "var(--ops-match)", bg: BACKGROUND, use: "DevicePane match check icon" },
  { fg: "var(--ops-diff)", bg: BACKGROUND, use: "DevicePane diff callout left border" },
  { fg: "var(--slide-lock-thumb-bg)", bg: "var(--slide-lock-track-bg)", use: "SlideToUnlock thumb on the locked track" },
  {
    fg: "var(--slide-lock-thumb-bg)",
    bg: "var(--slide-unlock-track-bg)",
    under: CARD,
    use: "SlideToUnlock thumb on the unlocked track",
  },
  { fg: "var(--slide-lock-thumb-fg)", bg: "var(--slide-lock-thumb-bg)", use: "SlideToUnlock thumb glyph" },
];

describe("theme tokens: status / accent colors as text and indicators (q10-c3-1)", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));
  const ratio = (theme: Theme, pair: Pair) =>
    contrast(APP_CSS, theme, pair.fg, pair.bg, { opacity: pair.opacity, under: pair.under });

  it.each(cases(STATUS_TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(STATUS_INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(ratio(theme, pair), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("keeps the dark theme on the WinUI status hex (only the light values moved)", () => {
    const dark = themeVars(APP_CSS, "dark");
    expect({
      running: dark.get("--status-running"),
      ready: dark.get("--status-ready"),
      fault: dark.get("--status-fault"),
      connected: dark.get("--conn-connected"),
      diff: dark.get("--ops-diff"),
      error: dark.get("--ops-error"),
      diffMuted: dark.get("--ops-diff-muted"),
      badgeFg: dark.get("--ops-status-badge-fg"),
    }).toEqual({
      running: "#60cdff",
      ready: "#6ccb5f",
      fault: "#ff99a4",
      connected: "#4cc980",
      diff: "#fbbf24",
      error: "#ef4444",
      diffMuted: "#9ca3af",
      badgeFg: "#000000",
    });
  });

  it("catches the pre-fix light values (WinUI brights as text, white on the match badge, light chip accents)", () => {
    const preFix = `:root {
      --background: 0 0% 100%; --card: 0 0% 100%;
      --status-running: #60cdff; --status-ready: #6ccb5f; --conn-connected: #4cc980;
      --ops-match: #4ade80; --ops-diff: #fbbf24; --ops-error: #ef4444; --ops-diff-muted: #9ca3af;
      --ops-server-accent: #16a34a; --ops-server-chip-bg: #223a2b;
      --ops-device-accent: #2563eb; --ops-device-chip-bg: #1d3149;
    }`;
    const ratios = {
      running: contrast(preFix, "light", "var(--status-running)", CARD),
      ready: contrast(preFix, "light", "var(--status-ready)", CARD),
      connected: contrast(preFix, "light", "var(--conn-connected)", CARD),
      match: contrast(preFix, "light", "var(--ops-match)", BACKGROUND),
      diff: contrast(preFix, "light", "var(--ops-diff)", BACKGROUND),
      error: contrast(preFix, "light", "var(--ops-error)", BACKGROUND),
      diffMuted: contrast(preFix, "light", "var(--ops-diff-muted)", BACKGROUND),
      whiteOnMatch: contrast(preFix, "light", "#ffffff", "var(--ops-match)"),
      serverChip: contrast(preFix, "light", "var(--ops-server-accent)", "var(--ops-server-chip-bg)"),
      deviceChip: contrast(preFix, "light", "var(--ops-device-accent)", "var(--ops-device-chip-bg)"),
    };
    for (const [name, value] of Object.entries(ratios)) {
      expect(value, name).toBeLessThan(TEXT_AA);
    }
  });

  it("catches the pre-fix dark --conn-neutral text (alpha 92/255 white, 3.3:1)", () => {
    const preFix = `:root { --card: 0 0% 100%; } .dark { --card: 240 10% 4%; --conn-neutral: rgba(255, 255, 255, 0.3608); }`;
    expect(contrast(preFix, "dark", "var(--conn-neutral)", CARD)).toBeLessThan(TEXT_AA);
  });

  it("catches muted text under the pre-fix offline-card opacity-60", () => {
    expect(
      contrast(APP_CSS, "light", MUTED_FOREGROUND, CARD, { opacity: 0.6, behind: BACKGROUND }),
    ).toBeLessThan(TEXT_AA);
  });
});

/**
 * Status tones (q10-c4-4, `lib/statusTone.ts`): ISA-101 calm colours. Words in a tone colour must
 * read at 4.5:1 on the card/page; stripes, progress fills, dots and icons at 3:1 on the card and on
 * the --muted progress track. Neutral words use --foreground (covered above), neutral fills the grey.
 */
const TONE_TOKENS = ["--tone-neutral", "--tone-active", "--tone-caution", "--tone-fault", "--tone-offline"];
const TONE_TEXT_PAIRS: Pair[] = TONE_TOKENS.filter((token) => token !== "--tone-neutral").flatMap((token) => [
  { fg: `var(${token})`, bg: CARD, use: `status word / badge word on the card (${token})` },
]).concat({ fg: "var(--tone-fault)", bg: MUTED, use: "오류 in the DeviceStatusPill" });
const TONE_INDICATOR_PAIRS: Pair[] = [
  ...TONE_TOKENS.flatMap((token) => [
    { fg: `var(${token})`, bg: CARD, use: `DeviceCard / DeviceHeader stripe, status icon (${token})` },
    { fg: `var(${token})`, bg: MUTED, use: `DeviceCard progress fill on its --muted track (${token})` },
  ]),
  { fg: "var(--traffic-tx-active)", bg: BACKGROUND, use: "active traffic dot (TX / uplink)" },
  { fg: "var(--traffic-rx-active)", bg: BACKGROUND, use: "active traffic dot (RX / downlink)" },
  { fg: "var(--traffic-online)", bg: BACKGROUND, use: "ServerChip online dot" },
  { fg: "var(--tone-caution)", bg: BACKGROUND, use: "TimeSyncBadge PC-clock alert icon" },
];

describe("theme tokens: status tones (q10-c4-4)", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));

  it.each(cases(TONE_TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(TONE_INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("the label on the neutral match / ok badge (--ops-match is the neutral tone) clears 4.5:1", () => {
    for (const theme of THEMES) {
      expect(themeVars(APP_CSS, theme).get("--ops-match")).toBe("var(--tone-neutral)");
      expect(contrast(APP_CSS, theme, "var(--ops-status-badge-fg)", "var(--ops-match)")).toBeGreaterThanOrEqual(TEXT_AA);
    }
  });

  it("keeps the five tones distinct where it matters: active, caution and fault never resolve to the same colour", () => {
    for (const theme of THEMES) {
      const vars = themeVars(APP_CSS, theme);
      const resolve = (token: string) => {
        let value = vars.get(token) ?? "";
        for (let i = 0; i < 10 && value.startsWith("var("); i++) {
          value = vars.get(value.slice(4, -1).trim()) ?? "";
        }
        return value;
      };
      const values = ["--tone-active", "--tone-caution", "--tone-fault"].map(resolve);
      expect(new Set(values).size, theme).toBe(3);
    }
  });
});

/**
 * q10-c9-C (reaudit-c8 §3): field outlines, the DayTimeline hours bar, the motor error badge, and no
 * text dimming while the dashboard scans.
 */
const INPUT_BORDER = "hsl(var(--input-border))";
const C9_TEXT_PAIRS: Pair[] = [
  { fg: "#ffffff", bg: "var(--conn-motor-error)", use: "MotorGrid 오류 badge label (white on the error fill)" },
];
const C9_INDICATOR_PAIRS: Pair[] = [
  { fg: INPUT_BORDER, bg: BACKGROUND, use: "Input / Select / TimeInput24 / textarea outline on the page" },
  { fg: INPUT_BORDER, bg: CARD, use: "Input / Select / TimeInput24 / textarea outline on a card" },
  { fg: "var(--ops-server-accent)", bg: MUTED, use: "DayTimeline on-screen hours bar (solid) on its --muted track" },
  { fg: "var(--ops-server-accent)", bg: BACKGROUND, use: "DayTimeline hours bar edge on the page" },
];

describe("theme tokens: field outlines, timeline bar, motor error badge (q10-c9-C)", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));

  it.each(cases(C9_TEXT_PAIRS))("$name is at least 4.5:1 with margin (>= 5)", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(5);
  });

  it.each(cases(C9_INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("catches the pre-fix values: --border outline, accent bar at opacity-70, white on #dc3545", () => {
    // A field outlined with the card --border (1.27:1 light, 1.34:1 dark).
    for (const theme of THEMES) {
      expect(contrast(APP_CSS, theme, "hsl(var(--border))", BACKGROUND), theme).toBeLessThan(UI_AA);
    }
    // The light bar was the legacy accent #16a34a at opacity-70 over --muted: 2.10:1.
    const vars = themeVars(APP_CSS, "light");
    const track = parseColor(MUTED, vars);
    const bar = over({ ...parseColor("#16a34a", vars), a: 0.7 }, track);
    const ratio = (luminance(track) + 0.05) / (luminance(bar) + 0.05);
    expect(ratio).toBeLessThan(UI_AA);
    expect(contrast(":root { --e: #dc3545; }", "light", "#ffffff", "var(--e)")).toBeLessThan(5);
  });

  it("the old scanning dim (opacity-60) would have taken card text below 4.5:1 in both themes", () => {
    for (const theme of THEMES) {
      expect(
        contrast(APP_CSS, theme, MUTED_FOREGROUND, CARD, { opacity: 0.6, behind: BACKGROUND }),
        theme,
      ).toBeLessThan(TEXT_AA);
    }
  });
});

/** Every selector the global keyboard focus rule must cover (q10-c4-3). */
const FOCUS_TARGETS = [
  "button",
  "a",
  '[role="button"]',
  '[role="tab"]',
  '[role="switch"]',
  '[role="menuitem"]',
  "summary",
  "input",
  "select",
  "textarea",
  '[tabindex]:not([tabindex="-1"])',
];

/** Innermost rules (no nested braces) as selector lists + declarations, in source order. */
function rules(css: string): { selectors: string[]; body: Map<string, string> }[] {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: match[1].split(",").map((selector) => selector.trim().replace(/\s+/g, " ")),
    body: declarations(match[2]),
  }));
}

function focusRule(css: string) {
  return rules(css).find((rule) => rule.selectors.includes("button:focus-visible"));
}

describe("app.css: one global :focus-visible ring (q10-c4-3)", () => {
  it("covers every interactive selector with a 2px --ring outline, a 2px offset and a --ring-halo band", () => {
    const rule = focusRule(APP_CSS);
    expect(rule, "no rule with button:focus-visible").toBeDefined();
    expect(rule?.selectors).toEqual(FOCUS_TARGETS.map((target) => `${target}:focus-visible`));
    expect(rule?.body.get("outline")).toBe("2px solid hsl(var(--ring))");
    expect(rule?.body.get("outline-offset")).toBe("2px");
    expect(rule?.body.get("box-shadow")).toBe("0 0 0 2px hsl(var(--ring-halo))");
    expect(rule?.body.has("transition")).toBe(false);
  });

  it("uses :focus-visible only — no :focus rule that would ring a mouse click", () => {
    const plainFocus = rules(APP_CSS).flatMap((rule) => rule.selectors).filter((s) => /:focus(?![-\w])/.test(s));
    expect(plainFocus).toEqual([]);
  });

  it("sits in @layer base, so a Tailwind utility can still override it deliberately", () => {
    const css = stripComments(APP_CSS);
    const layer = css.indexOf("@layer base");
    expect(layer).toBeGreaterThanOrEqual(0);
    expect(css.indexOf("button:focus-visible")).toBeGreaterThan(layer);
  });

  it("defines --ring and --ring-halo in :root (dark resolves through --primary / --canvas, t19-c12b)", () => {
    for (const theme of THEMES) {
      const vars = themeVars(APP_CSS, theme);
      expect(vars.get("--ring"), theme).toBe("var(--primary)");
      expect(vars.get("--ring-halo"), theme).toBe("var(--canvas)");
    }
  });

  it("zeroes transitions under prefers-reduced-motion (covers transition-colors on focused controls)", () => {
    const block = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(stripComments(APP_CSS))?.[1];
    expect(block).toBeDefined();
    expect(declarations(/\{([^{}]*)\}/.exec(block ?? "")?.[1] ?? "").get("transition-duration")).toBe(
      "0.01ms !important",
    );
  });

  it("reserves a sticky page header's height when focus scrolls <main> (WCAG 2.4.11)", () => {
    const rule = rules(APP_CSS).find((r) => r.selectors.includes("main:has([data-sticky-header])"));
    expect(rule?.body.get("scroll-padding-top")).toBe("7rem");
  });

  it("is rejected for the pre-fix stylesheet (only a manual-guide focus rule)", () => {
    const preFix = `.manual-guide-steps li:focus-visible { outline: 2px solid hsl(var(--primary)); }`;
    expect(focusRule(preFix)).toBeUndefined();
  });
});

/**
 * t19-c7a surface hierarchy: --canvas (body: title bar, sidebar, page) under --card / --background
 * surfaces. Text that sits straight on the canvas, the title-bar status pill (a card surface), the
 * tinted selected nav row, and the indicators that now meet the canvas instead of white / near-black.
 */
const CANVAS = "hsl(var(--canvas))";
const PRIMARY_SUBTLE = "hsl(var(--primary-subtle))";
const C7A_TEXT_PAIRS: Pair[] = [
  { fg: FOREGROUND, bg: CANVAS, use: "page headings, sidebar rows, body text on the canvas" },
  { fg: MUTED_FOREGROUND, bg: CANVAS, use: "secondary text on the canvas (saved-vs-found line, version badge)" },
  { fg: PRIMARY, bg: CANVAS, use: "link text on the canvas" },
  { fg: "var(--conn-critical)", bg: CANVAS, use: "error text on the canvas" },
  { fg: "var(--conn-caution-fg)", bg: CANVAS, use: "caution text on the canvas" },
  { fg: STATUS_OFFLINE, bg: CARD, use: "title-bar status pill text while disconnected" },
  { fg: "var(--conn-critical)", bg: CARD, use: "title-bar status pill: connect error / error count > 0, critical chip" },
  { fg: PRIMARY, bg: PRIMARY_SUBTLE, use: "selected sidebar row (tint + primary text)" },
  { fg: PRIMARY_FOREGROUND, bg: PRIMARY, use: "default Button label, also on a canvas page" },
];
const C7A_INDICATOR_PAIRS: Pair[] = [
  { fg: RING, bg: PAGE_CANVAS, use: "focus ring outer edge on the canvas (a DeviceCard's shadow replaces its halo)" },
  { fg: RING, bg: PRIMARY_SUBTLE, use: "focus ring next to the selected sidebar row's tint" },
  { fg: INPUT_BORDER, bg: CANVAS, use: "field outline straight on the canvas" },
  { fg: SWITCH_OFF, bg: CANVAS, use: "Switch off track straight on the canvas" },
];

describe("theme tokens: surface hierarchy, title-bar pill, selected nav row (t19-c7a)", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));

  it.each(cases(C7A_TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(C7A_INDICATOR_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  /** Surfaces step away from the canvas: darker canvas under white in light, lighter surfaces in dark. */
  function surfaceStep(css: string, theme: Theme): { card: number; popup: number } {
    const vars = themeVars(css, theme);
    const canvas = luminance(parseColor(CANVAS, vars));
    return {
      card: luminance(parseColor(CARD, vars)) - canvas,
      popup: luminance(parseColor(BACKGROUND, vars)) - canvas,
    };
  }

  it("raises cards and popups above the canvas in both themes, and paints the body with the canvas", () => {
    for (const theme of THEMES) {
      const step = surfaceStep(APP_CSS, theme);
      expect(step.card, theme).toBeGreaterThan(0);
      expect(step.popup, theme).toBeGreaterThan(0);
    }
    expect(declarations(ruleBody(APP_CSS, "body") ?? "").get("background-color")).toBe(CANVAS);
  });

  it("defines both elevation shadows per theme and maps them to shadow-surface utilities", () => {
    for (const theme of THEMES) {
      const vars = themeVars(APP_CSS, theme);
      expect(vars.get("--elevation-surface"), theme).toMatch(/rgb\(/);
      expect(vars.get("--elevation-surface-hover"), theme).toMatch(/rgb\(/);
    }
    const dark = declarations(ruleBody(APP_CSS, ".dark") ?? "");
    expect(dark.has("--elevation-surface") && dark.has("--canvas") && dark.has("--primary-subtle")).toBe(true);
    expect(stripComments(APP_CSS)).toMatch(/--shadow-surface:\s*var\(--elevation-surface\)/);
  });

  it("keeps the ring off a dialog's programmatically focused tabindex=-1 title (t19-c14b)", () => {
    const rule = ruleBody(APP_CSS, '[role="dialog"] [tabindex="-1"]:focus-visible') ?? "";
    expect(declarations(rule).get("outline")).toBe("none");
    // The global ring never targets a tabindex=-1 element in the first place.
    expect(stripComments(APP_CSS)).toMatch(/\[tabindex\]:not\(\[tabindex="-1"\]\):focus-visible/);
  });

  it("gives dialog bodies, the toast strip and the wizard body one CSS-only scroll-edge recipe (t19-c14b, c24b)", () => {
    for (const theme of THEMES) {
      expect(themeVars(APP_CSS, theme).get("--scroll-shadow"), theme).toMatch(/rgb\(/);
    }
    const body = ruleBody(APP_CSS, "[data-dialog-body],\n  [data-toast-scroll],\n  [data-wizard-body]") ?? "";
    const background = declarations(body).get("background") ?? "";
    // Covers in the surface colour scroll with the content; the hairlines and fades stay on the box edges.
    expect(background.match(/hsl\(var\(--scroll-surface\)\)/g)).toHaveLength(2);
    expect(background.match(/no-repeat local/g)).toHaveLength(2);
    expect(background.match(/var\(--scroll-shadow\)/g)).toHaveLength(2);
    expect(background.match(/100% 1px no-repeat scroll/g)).toHaveLength(2);
    expect(background.match(/no-repeat scroll/g)).toHaveLength(4);
    expect(declarations(body).get("background-color")).toBe("hsl(var(--scroll-surface))");
    for (const [selector, surface] of [
      ["data-dialog-body", "background"],
      ["data-toast-scroll", "canvas"],
      ["data-wizard-body", "card"],
    ]) {
      expect(stripComments(APP_CSS)).toMatch(new RegExp(`\\[${selector}\\]\\s*\\{\\s*--scroll-surface:\\s*var\\(--${surface}\\);\\s*\\}`));
    }
  });

  // At the fade's darkest point (the box edge) the first row's text sits on --scroll-shadow over the surface. Text,
  // muted text included, keeps AA there, and the fade stays a hint (≤ 1.2:1 against the bare surface), not a band.
  it.each(THEMES)("keeps first-row text readable under the scroll fade's darkest point (%s, t19-c24b)", (theme) => {
    for (const surface of [CARD, BACKGROUND, PAGE_CANVAS]) {
      for (const text of [FOREGROUND, MUTED_FOREGROUND]) {
        const ratio = contrast(APP_CSS, theme, text, "var(--scroll-shadow)", { under: surface });
        expect(ratio, `${text} on ${surface}`).toBeGreaterThanOrEqual(TEXT_AA);
      }
      expect(contrast(APP_CSS, theme, "var(--scroll-shadow)", surface), surface).toBeLessThanOrEqual(1.2);
    }
  });

  it("rejects the pre-c24b light fade (0.12): muted text drops to 4.2:1 and the edge reads as a 1.29:1 band", () => {
    const light = APP_CSS.replace("--scroll-shadow: rgb(16 16 24 / 0.04)", "--scroll-shadow: rgb(16 16 24 / 0.12)");
    expect(contrast(light, "light", MUTED_FOREGROUND, "var(--scroll-shadow)", { under: CARD })).toBeLessThan(TEXT_AA);
    expect(contrast(light, "light", "var(--scroll-shadow)", CARD)).toBeGreaterThan(1.2);
  });

  it("is rejected for the pre-fix flat surfaces (--card equal to the page in both themes)", () => {
    const preFix = `
      :root { --canvas: 0 0% 100%; --background: 0 0% 100%; --card: 0 0% 100%; }
      .dark { --canvas: 240 10% 4%; --background: 240 10% 4%; --card: 240 10% 4%; }
    `;
    for (const theme of THEMES) {
      expect(surfaceStep(preFix, theme).card, theme).toBe(0);
    }
  });
});

/*
 * Device detail slice 2 (t19-c8a): disabled controls go grey instead of fading, the selected file row
 * / tree item is --primary on --primary-subtle, and the relay warning callout has its own edge token.
 * Disabled labels are held to 3:1 (WCAG exempts them; we still want them legible), the rest to AA.
 */
const C8A_TEXT_PAIRS: Pair[] = [
  { fg: PRIMARY, bg: "hsl(var(--primary-subtle))", use: "selected motion-file row / file-tree item label" },
  { fg: MUTED_FOREGROUND, bg: "hsl(var(--primary-subtle))", use: "file size on a selected motion-file row" },
  { fg: FOREGROUND, bg: "var(--conn-caution-bg)", use: "relay warning callout text" },
];
const C8A_UI_PAIRS: Pair[] = [
  { fg: MUTED_FOREGROUND, bg: MUTED, use: "disabled default Button / Power ON-OFF label on its grey fill" },
  { fg: "var(--callout-caution-border)", bg: CARD, use: "relay warning callout edge on the card" },
  { fg: "var(--callout-caution-border)", bg: "var(--conn-caution-bg)", use: "relay warning callout edge on its fill" },
  { fg: "var(--conn-caution-fg)", bg: "var(--conn-caution-bg)", use: "relay warning callout icon" },
];

describe("device detail (t19-c8a): selected rows, disabled controls, caution callout", () => {
  const cases = (pairs: Pair[]) =>
    THEMES.flatMap((theme) => pairs.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })));

  it.each(cases(C8A_TEXT_PAIRS))("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it.each(cases(C8A_UI_PAIRS))("$name is at least 3:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(UI_AA);
  });

  it("catches the pre-fix faded disabled controls (opacity-50 over the card)", () => {
    const faded = (theme: Theme, fg: string, bg: string) => contrast(APP_CSS, theme, fg, bg, { opacity: 0.5, behind: CARD });
    // Disabled primary: half-opacity blue under its label, 2.3:1 light / 2.5:1 dark.
    for (const theme of THEMES) {
      expect(faded(theme, PRIMARY_FOREGROUND, PRIMARY), theme).toBeLessThan(UI_AA);
    }
    // Light Power OFF / ON tints faded the same way: 2.6 / 2.4:1.
    expect(faded("light", "var(--relay-power-off-fg)", "var(--relay-power-off-bg)")).toBeLessThan(UI_AA);
    expect(faded("light", "var(--relay-power-on-fg)", "var(--relay-power-on-bg)")).toBeLessThan(UI_AA);
  });

  it("paints disabled Power ON/OFF with the grey tokens at full opacity, over the inline idle style", () => {
    const rule = /\.relay-power-off-btn:disabled,\s*\.relay-power-on-btn:disabled\s*\{([^{}]*)\}/.exec(
      stripComments(APP_CSS),
    )?.[1];
    expect(rule).toBeDefined();
    const body = declarations(rule ?? "");
    expect(body.get("opacity")).toBe("1");
    expect(body.get("background-color")).toBe(`${MUTED} !important`);
    expect(body.get("color")).toBe(`${MUTED_FOREGROUND} !important`);
  });

  it("tones down the dark callout edge but keeps it a visible edge", () => {
    // #fce100 itself was 13.7:1 on the dark card — a glaring outline for an always-on notice.
    expect(contrast(APP_CSS, "dark", "var(--conn-caution-fg)", CARD)).toBeGreaterThan(10);
    expect(contrast(APP_CSS, "dark", "var(--callout-caution-border)", CARD)).toBeLessThan(7);
  });
});

/*
 * Setup slice 3 (t19-c9a): a disabled outline / ghost Button greys its label at full opacity instead of
 * fading to half (`ui/button.tsx`). Outline/ghost have no fill, so the label meets whatever it sits on:
 * the card (settings cards, the Operating Hours shell), the canvas (the pinned write bars), a popup,
 * and the --muted hover / selected fill.
 */
const C9A_DISABLED_LABEL_PAIRS: Pair[] = [
  { fg: MUTED_FOREGROUND, bg: CARD, use: "disabled outline / ghost Button label on a card (Power tab 에러 클리어)" },
  { fg: MUTED_FOREGROUND, bg: CANVAS, use: "disabled outline Button label on the canvas (Operating Hours write bar)" },
  { fg: MUTED_FOREGROUND, bg: BACKGROUND, use: "disabled outline / ghost Button label in a popup / dialog" },
  { fg: MUTED_FOREGROUND, bg: MUTED, use: "disabled ghost Button label on a --muted row" },
];

describe("setup slice 3 (t19-c9a): disabled outline / ghost Button labels", () => {
  const cases = THEMES.flatMap((theme) =>
    C9A_DISABLED_LABEL_PAIRS.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })),
  );

  it.each(cases)("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it("catches the pre-fix half-faded light outline label (foreground at opacity-50: 3.7:1 on the card / canvas)", () => {
    const faded = (behind: string) => contrast(APP_CSS, "light", FOREGROUND, behind, { opacity: 0.5, behind });
    expect(faded(CARD)).toBeLessThan(TEXT_AA);
    expect(faded(CANVAS)).toBeLessThan(TEXT_AA);
  });
});

/*
 * Diagnostics slice 4 (t19-c10b): serial / packet / server traffic rows sit on the card, on the zebra band
 * (`bg-muted/50`, checked here against full --muted — the worst case) and on the --primary-subtle selected /
 * find row. The TX/RX arrow colours, the muted timestamp, the critical status code / parse error and the body
 * text must all keep 4.5:1 there. Disabled danger Buttons and Selects grey to --muted-foreground on --muted
 * instead of fading.
 */
const SERIAL_TX = "hsl(var(--serial-tx))";
const SERIAL_RX = "hsl(var(--serial-rx))";
const ROW_BACKGROUNDS: [string, string][] = [
  [CARD, "card row"],
  [MUTED, "zebra / hovered row"],
  [PRIMARY_SUBTLE, "selected / find row"],
];
const C10B_ROW_TEXT: [string, string][] = [
  [SERIAL_TX, "TX arrow / packet row"],
  [SERIAL_RX, "RX arrow / packet row"],
  [MUTED_FOREGROUND, "timestamp / message"],
  ["var(--conn-critical)", "non-2xx status / parse error"],
  [FOREGROUND, "payload / path"],
];
const C10B_TEXT_PAIRS: Pair[] = C10B_ROW_TEXT.flatMap(([fg, what]) =>
  ROW_BACKGROUNDS.map(([bg, where]) => ({ fg, bg, use: `${what} on a ${where}` })),
);
const C10B_DISABLED_PAIRS: Pair[] = [
  { fg: MUTED_FOREGROUND, bg: MUTED, use: "disabled danger Button / Select (grey fill + grey label)" },
];

describe("diagnostics slice 4 (t19-c10b): traffic rows, disabled danger / select", () => {
  const cases = THEMES.flatMap((theme) =>
    [...C10B_TEXT_PAIRS, ...C10B_DISABLED_PAIRS].map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` })),
  );

  it.each(cases)("$name is at least 4.5:1", ({ theme, pair }) => {
    expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
  });

  it("TX is the --primary blue in light (no parallel accent); dark keeps the WinUI DarkTxBrush", () => {
    expect(themeVars(APP_CSS, "light").get("--serial-tx")).toBe("var(--primary)");
    expect(themeVars(APP_CSS, "dark").get("--serial-tx")).toBe("209 57% 63%");
  });

  it("catches the pre-fix light TX (221 83% 53%: 4.48:1 on the selected row) and the faded disabled danger", () => {
    const preFix = APP_CSS.replace("--serial-tx: var(--primary);", "--serial-tx: 221 83% 53%;");
    expect(contrast(preFix, "light", SERIAL_TX, PRIMARY_SUBTLE)).toBeLessThan(TEXT_AA);
    for (const theme of THEMES) {
      const faded = contrast(APP_CSS, theme, DANGER_FOREGROUND, DANGER, { opacity: 0.5, behind: CANVAS });
      expect(faded, theme).toBeLessThan(UI_AA);
    }
  });
});

/*
 * App-wide polish (t19-c11b): a disabled Input / file editor Textarea greys like a disabled Select — the value in
 * --muted-foreground on --muted at full opacity; the placeholder steps back to --muted-foreground/80 but keeps 3:1.
 */
describe("app-wide polish (t19-c11b): disabled Input / Textarea", () => {
  it.each(THEMES)("%s: disabled value is at least 4.5:1 and the placeholder at least 3:1 on --muted", (theme) => {
    expect(contrast(APP_CSS, theme, MUTED_FOREGROUND, MUTED)).toBeGreaterThanOrEqual(TEXT_AA);
    expect(contrast(APP_CSS, theme, MUTED_FOREGROUND, MUTED, { opacity: 0.8, behind: MUTED })).toBeGreaterThanOrEqual(UI_AA);
  });

  it("catches the pre-fix faded disabled input (foreground at opacity-50 over the card)", () => {
    expect(contrast(APP_CSS, "light", FOREGROUND, CARD, { opacity: 0.5, behind: CARD })).toBeLessThan(TEXT_AA);
  });
});

/*
 * Busy primary Button (t19-c17b): while `pending` a default Button mutes to --primary-subtle with its label and
 * spinner in --primary instead of staying full blue. Same pair as the selected file row, held to AA here for
 * the Button use; the old "full blue while busy" read as an enabled, clickable primary.
 */
const C17B_TEXT_PAIRS: Pair[] = [
  { fg: PRIMARY, bg: "hsl(var(--primary-subtle))", use: "pending default Button label + spinner on its muted fill" },
];

describe("busy primary Button (t19-c17b)", () => {
  it.each(THEMES.flatMap((theme) => C17B_TEXT_PAIRS.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` }))))(
    "$name is at least 4.5:1",
    ({ theme, pair }) => {
      expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
    },
  );
});

/*
 * Busy danger Button (t19-c18b): while `pending` a danger Button mutes to --danger-subtle with its label and
 * spinner in --danger — the primary treatment of t19-c17b — instead of the neutral grey that read as disabled.
 */
const C18B_TEXT_PAIRS: Pair[] = [
  { fg: DANGER, bg: "var(--danger-subtle)", use: "pending danger Button label + spinner on its muted fill" },
];

describe("busy danger Button (t19-c18b)", () => {
  it.each(THEMES.flatMap((theme) => C18B_TEXT_PAIRS.map((pair) => ({ theme, pair, name: `${theme}: ${pair.use}` }))))(
    "$name is at least 4.5:1",
    ({ theme, pair }) => {
      expect(contrast(APP_CSS, theme, pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(TEXT_AA);
    },
  );
});

/* 「날짜별 예외」: the override blue as text on its own tints, over the card the panes and the list sit on. */
describe("date overrides: the override blue", () => {
  const OVERRIDE = "var(--ops-override)";
  const surfaces = ["var(--ops-override-highlight)", "var(--ops-override-subtle)"];

  it.each(THEMES.flatMap((theme) => surfaces.map((surface) => ({ theme, surface }))))(
    "$theme: chip and text on $surface are at least 4.5:1",
    ({ theme, surface }) => {
      expect(contrast(APP_CSS, theme, OVERRIDE, surface, { under: CARD })).toBeGreaterThanOrEqual(TEXT_AA);
      expect(contrast(APP_CSS, theme, FOREGROUND, surface, { under: CARD })).toBeGreaterThanOrEqual(TEXT_AA);
    },
  );
});
