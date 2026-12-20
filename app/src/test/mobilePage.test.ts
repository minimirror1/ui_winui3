import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The page a phone gets from the PC (`acc-wallpaper/mobile/`, compiled into the app): plain files, served without
 * internet. Its markup and its pixels are covered in Rust and in a browser; here are its words and its arithmetic.
 */
const DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../src-tauri/crates/acc-wallpaper/mobile",
);
const FILES = ["index.html", "gone.html", "busy.html", "app.css", "app.js", "logic.js", "strings.js"];
const read = (file: string) => readFileSync(path.join(DIR, file), "utf-8");

interface Size {
  width: number;
  height: number;
}
interface View {
  zoom: number;
  x: number;
  y: number;
}
interface Logic {
  cells: (rows: number[], width: number, height: number) => (Size & { x: number; y: number })[];
  layoutName: (rows: number[]) => string;
  START_VIEW: View;
  clampView: (view: View, photo: Size, cell: Size) => View;
  cropOf: (view: View, photo: Size, cell: Size) => { x: number; y: number; w: number; h: number };
  moveView: (view: View, photo: Size, cell: Size, from: object, to: object, factor?: number) => View;
  neededEdge: (view: View, photo: Size, cell: Size) => number;
  swapped: <T>(list: T[], a: number, b: number) => T[];
  clock: (seconds: number) => string;
}
interface Strings {
  STRINGS: Record<"ko" | "en" | "zh", Record<string, string>>;
  pickLanguage: (preferred: string[]) => string;
}

const logic = (await import(/* @vite-ignore */ path.join(DIR, "logic.js"))) as Logic;
const { STRINGS, pickLanguage } = (await import(/* @vite-ignore */ path.join(DIR, "strings.js"))) as Strings;

describe("words", () => {
  it("has every string, with the same placeholders, in ko, en and zh", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
    for (const language of ["en", "zh"] as const) {
      expect(Object.keys(STRINGS[language]).sort()).toEqual(Object.keys(STRINGS.ko).sort());
      for (const [key, text] of Object.entries(STRINGS.ko)) {
        expect(placeholders(STRINGS[language][key]), `${language}.${key}`).toEqual(placeholders(text));
      }
    }
  });

  it("speaks 합니다체 only, in the fixed pages too", () => {
    const korean = [...Object.values(STRINGS.ko), read("index.html"), read("gone.html"), read("busy.html")];
    for (const text of korean) {
      const informal = [...text.matchAll(/([가-힣][요죠])(?=$|[\s.,!?)<\]"'”’:;…])/gu)].map((match) => match[1]);
      expect(informal.filter((tail) => !["필요", "중요"].includes(tail)), text.slice(0, 80)).toEqual([]);
    }
  });

  it("follows the phone's language, Korean when it is none of ours", () => {
    expect(pickLanguage(["zh-TW"])).toBe("zh");
    expect(pickLanguage(["en-US", "ko"])).toBe("en");
    expect(pickLanguage(["fr"])).toBe("ko");
  });
});

it("asks nothing of the internet", () => {
  for (const file of FILES) {
    expect(read(file), file).not.toMatch(/https?:\/\/|["'(]\/\/\w/);
  }
});

describe("arithmetic", () => {
  const { cells, cropOf, clampView, moveView, START_VIEW } = logic;

  it.each([[[1]], [[2]], [[3]], [[2, 2]], [[3, 2]], [[3, 3]]])("%o covers the picture without a gap or overlap", (rows) => {
    for (const [width, height] of [
      [1920, 1080],
      [1366, 768],
      [1080, 1920],
    ]) {
      const covered = new Uint8Array(width * height);
      for (const cell of cells(rows, width, height)) {
        for (let y = cell.y; y < cell.y + cell.height; y++) {
          for (let x = cell.x; x < cell.x + cell.width; x++) covered[y * width + x] += 1;
        }
      }
      expect(covered.every((times) => times === 1)).toBe(true);
    }
  });

  it("names the layouts", () => {
    expect([[3, 2], [3, 3], [2]].map(logic.layoutName)).toEqual(["3+2", "3×2", "2×1"]);
  });

  const photo = { width: 4000, height: 3000 };
  const cell = { width: 640, height: 540 };

  it("crops to the cell's shape, inside the photo, at every zoom", () => {
    for (const view of [START_VIEW, { zoom: 9, x: -3, y: 7 }, { zoom: 2.5, x: 0, y: 1 }]) {
      const { x, y, w, h } = cropOf(view, photo, cell);
      expect((w * photo.width) / (h * photo.height)).toBeCloseTo(cell.width / cell.height);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(Math.max(x + w, y + h)).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(clampView({ zoom: 9, x: 0.5, y: 0.5 }, photo, cell).zoom).toBe(4);
  });

  it("keeps the point under the fingers while pinching", () => {
    const finger = { x: 0.2, y: -0.1 };
    const under = (view: View) => {
      const { x, y, w, h } = cropOf(view, photo, cell);
      return { x: x + (finger.x + 0.5) * w, y: y + (finger.y + 0.5) * h };
    };
    const zoomed = moveView(START_VIEW, photo, cell, finger, finger, 2);
    expect(zoomed.zoom).toBe(2);
    expect(under(zoomed).x).toBeCloseTo(under(START_VIEW).x);
    expect(under(zoomed).y).toBeCloseTo(under(START_VIEW).y);
  });

  it("sends enough pixels for the cell and never more than the photo has", () => {
    // Rounded up, so a pixel more is fine and one less is not.
    expect([720, 721]).toContain(logic.neededEdge(START_VIEW, photo, cell));
    expect([2880, 2881]).toContain(logic.neededEdge({ zoom: 4, x: 0.5, y: 0.5 }, photo, cell));
    expect(logic.neededEdge(START_VIEW, { width: 300, height: 200 }, cell)).toBe(300);
  });

  it("swaps two photos and writes a clock", () => {
    expect(logic.swapped(["a", "b", "c"], 0, 2)).toEqual(["c", "b", "a"]);
    expect(logic.clock(582)).toBe("09:42");
  });
});
