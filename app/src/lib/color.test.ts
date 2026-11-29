import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  boolToRelayLockBrush,
  motorErrorBrush,
  opsCompareStatusBrush,
  opsDeviceStatusBadgeBrush,
  opsDeviceStatusBadgeTextBrush,
  opsDiffDayTextBrush,
  opsDiffHighlight,
} from "./color";

describe("motorErrorBrush", () => {
  it("error is var(--conn-motor-error) #DC3545, else transparent", () => {
    expect(motorErrorBrush(true)).toBe("var(--conn-motor-error)");
    expect(motorErrorBrush(false)).toBe("transparent");
  });
});

describe("boolToRelayLockBrush", () => {
  it("unlocked (true) is var(--conn-success) #6CCB5F, else neutral", () => {
    expect(boolToRelayLockBrush(true)).toBe("var(--conn-success)");
    expect(boolToRelayLockBrush(false)).toBe("var(--conn-neutral)");
  });
});

describe("opsDiffHighlight", () => {
  it("diff row is the amber alpha-45/255 token, else transparent", () => {
    expect(opsDiffHighlight(true)).toBe("var(--ops-diff-highlight)");
    expect(opsDiffHighlight(false)).toBe("transparent");
  });
});

describe("opsCompareStatusBrush", () => {
  it.each([
    ["match", "var(--ops-match)"],
    ["diff", "var(--ops-diff)"],
    ["error", "var(--ops-error)"],
    ["unknown", "var(--ops-error)"],
  ])("%s -> %s", (status, expected) => {
    expect(opsCompareStatusBrush(status)).toBe(expected);
  });
});

describe("opsDiffDayTextBrush", () => {
  it("diff (true) is amber, else muted", () => {
    expect(opsDiffDayTextBrush(true)).toBe("var(--ops-diff)");
    expect(opsDiffDayTextBrush(false)).toBe("var(--ops-diff-muted)");
  });
});

describe("opsDeviceStatusBadgeBrush", () => {
  it.each([
    ["ok", "var(--ops-match)"],
    ["diff", "var(--ops-diff)"],
    ["err", "var(--ops-error)"],
    ["idle", "var(--ops-idle)"],
    ["unknown", "var(--ops-idle)"],
  ])("%s -> %s", (status, expected) => {
    expect(opsDeviceStatusBadgeBrush(status)).toBe(expected);
  });
});

describe("opsDeviceStatusBadgeTextBrush", () => {
  it.each([
    ["ok", "var(--ops-status-badge-fg)"],
    ["diff", "var(--ops-status-badge-fg)"],
    ["err", "var(--ops-status-badge-fg)"],
    ["idle", "hsl(var(--foreground))"],
    ["unknown", "hsl(var(--foreground))"],
  ])("%s -> %s", (status, expected) => {
    expect(opsDeviceStatusBadgeTextBrush(status)).toBe(expected);
  });

  /** WCAG 2.x relative luminance of a `#rrggbb` color. */
  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a: string, b: string): number {
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
  }

  // The light (`:root`) fills and label; the dark pairs are covered in `test/theme-contrast.test.ts`.
  const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app.css"), "utf-8");
  const token = (name: string): string => {
    const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6});`).exec(css);
    if (!match) throw new Error(`--${name} is not a #rrggbb color in app.css`);
    return match[1];
  };

  // --ops-match is now the neutral tone alias (q10-c4-4), checked in both themes by theme-contrast.test.ts.
  it.each(["ops-diff", "ops-error"])("the label on --%s clears 4.5:1", (fill) => {
    expect(contrast(token("ops-status-badge-fg"), token(fill))).toBeGreaterThanOrEqual(4.5);
  });
});
