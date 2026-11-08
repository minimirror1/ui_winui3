import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Window-chrome invariants for the frameless main window (`decorations: false`).
 *
 * With native decorations off, dragging, double-click maximize and the caption buttons all go
 * through Tauri's window commands, which the ACL rejects unless the capability grants them — and a
 * rejection is silent in the UI (the drag simply never starts). The DOM side (`data-tauri-drag-region`)
 * is covered by `shell/TitleBar.test.tsx`; this file pins the config side. Files are read from disk,
 * like `release-config.test.ts`.
 */

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const TAURI_DIR = path.join(APP_DIR, "src-tauri");

interface WindowConf {
  label: string;
  decorations?: boolean;
  resizable?: boolean;
  maximizable?: boolean;
}

interface TauriConf {
  app: { windows: WindowConf[] };
}

interface Capability {
  windows: string[];
  permissions: Array<string | { identifier: string }>;
}

function readText(...segments: string[]): string {
  return readFileSync(path.join(...segments), "utf-8");
}

const conf = JSON.parse(readText(TAURI_DIR, "tauri.conf.json")) as TauriConf;
const capability = JSON.parse(readText(TAURI_DIR, "capabilities", "default.json")) as Capability;
const permissions = capability.permissions.map((entry) =>
  typeof entry === "string" ? entry : entry.identifier,
);
const mainWindow = conf.app.windows.find((window) => window.label === "main");

/**
 * Commands the title bar relies on, and the permission that grants each:
 * - `start_dragging` (single click on the drag region) is NOT in `core:window:default`.
 * - `internal_toggle_maximize` (double click on the drag region) IS in `core:window:default`,
 *   which `core:default` includes — so either of those, or the explicit permission, is enough.
 * - `minimize` / `toggle_maximize` / `close` back the caption buttons in `TitleBar.tsx`.
 */
describe("main window frame", () => {
  it("is the frameless window the custom title bar replaces", () => {
    expect(mainWindow, "tauri.conf.json must declare the 'main' window").toBeDefined();
    expect(mainWindow?.decorations).toBe(false);
  });

  it("can still be maximized and moved — nothing turns resizing or maximizing off", () => {
    expect(mainWindow?.resizable).not.toBe(false);
    expect(mainWindow?.maximizable).not.toBe(false);
  });
});

describe("window permissions", () => {
  it("applies the capability to the main window", () => {
    expect(capability.windows).toContain("main");
  });

  it("grants start_dragging, which core:window:default does not include", () => {
    expect(permissions).toContain("core:window:allow-start-dragging");
  });

  it("grants internal_toggle_maximize for double-click maximize", () => {
    const grantsIt =
      permissions.includes("core:default") ||
      permissions.includes("core:window:default") ||
      permissions.includes("core:window:allow-internal-toggle-maximize");
    expect(grantsIt).toBe(true);
  });

  it.each([
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-close",
  ])("grants %s for the caption buttons", (permission) => {
    expect(permissions).toContain(permission);
  });

  it("denies none of the above", () => {
    const denied = permissions.filter((permission) => permission.includes(":deny-"));
    expect(denied).toEqual([]);
  });
});

describe("drag-region runtime", () => {
  /**
   * `TitleBar.tsx` uses `data-tauri-drag-region="deep"`. Tauri 2.12.1 is the version whose injected
   * `drag.js` was read for that semantics (bare attribute = the element itself only, "deep" = whole
   * subtree minus clickable elements, "false" = opt out); an older lockfile pin would silently
   * degrade the bar to the bare-attribute behaviour that made the window undraggable.
   */
  const MIN_TAURI = [2, 12, 1];

  it("pins a tauri crate that understands data-tauri-drag-region=\"deep\"", () => {
    const lock = readText(TAURI_DIR, "Cargo.lock");
    const match = /\[\[package\]\]\r?\nname = "tauri"\r?\nversion = "(\d+)\.(\d+)\.(\d+)"/.exec(lock);
    expect(match, "Cargo.lock has no tauri entry").not.toBeNull();
    const pinned = [Number(match?.[1]), Number(match?.[2]), Number(match?.[3])];
    const isAtLeast =
      pinned[0] !== MIN_TAURI[0]
        ? pinned[0] > MIN_TAURI[0]
        : pinned[1] !== MIN_TAURI[1]
          ? pinned[1] > MIN_TAURI[1]
          : pinned[2] >= MIN_TAURI[2];
    expect(isAtLeast, `tauri ${pinned.join(".")} < ${MIN_TAURI.join(".")}`).toBe(true);
  });
});
