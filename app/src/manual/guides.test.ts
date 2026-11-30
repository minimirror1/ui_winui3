import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/i18n/languages";
import { getAllTopics } from "./loader";
import { getGuide, getGuideIds, GUIDE_FENCE_RE, loadGuides, validateGuide } from "./guides";

const IMAGES = { "shot.png": "/assets/shot.png" };

function base(overrides: Record<string, unknown> = {}) {
  return {
    image: "shot.png",
    width: 200,
    height: 100,
    alt: { ko: "화면", en: "Screen", zh: "界面" },
    annotations: [
      { type: "box", x: 10, y: 10, w: 50, h: 20, n: 1, label: { ko: "여기", en: "Here", zh: "这里" } },
      { type: "arrow", from: [100, 90], to: [150, 50], n: 2 },
      { type: "underline", x: 10, y: 80, w: 40 },
      { type: "callout", x: 180, y: 20, n: 2 },
      { type: "highlight", x: 0, y: 0, w: 100, h: 50 },
    ],
    steps: [
      { n: 1, text: { ko: "첫째", en: "First", zh: "第一" } },
      { n: 2, text: { ko: "둘째", en: "Second", zh: "第二" } },
    ],
    ...overrides,
  };
}

describe("validateGuide", () => {
  it("accepts every annotation type and resolves the image URL", () => {
    const guide = validateGuide("demo", base(), IMAGES);

    expect(guide.src).toBe("/assets/shot.png");
    expect(guide.annotations.map((a) => a.type)).toEqual(["box", "arrow", "underline", "callout", "highlight"]);
    expect(guide.steps.map((s) => s.n)).toEqual([1, 2]);
  });

  it("allows a guide without steps when nothing is numbered", () => {
    const guide = validateGuide("demo", base({ annotations: [{ type: "highlight", x: 0, y: 0, w: 10, h: 10 }], steps: undefined }), IMAGES);

    expect(guide.steps).toEqual([]);
  });

  it.each([
    ["an unknown image", { image: "nope.png" }, /"image" must name a file in manual\/guides\/img\/ \(got "nope.png"\)/],
    ["a non-integer width", { width: 12.5 }, /"width" must be a positive integer/],
    ["a missing en alt", { alt: { ko: "화면", zh: "界面" } }, /"alt"\.en must be a non-empty string/],
    ["a missing zh alt", { alt: { ko: "화면", en: "Screen" } }, /"alt"\.zh must be a non-empty string/],
    ["a blank zh step text", { steps: [{ n: 1, text: { ko: "a", en: "a", zh: " " } }, base().steps[1]] }, /steps\[0\]\.text\.zh must be a non-empty string/],
    ["a missing zh box label", { annotations: [{ type: "box", x: 1, y: 1, w: 5, h: 5, label: { ko: "a", en: "a" } }], steps: [] }, /annotations\[0\]\.label\.zh must be a non-empty string/],
    ["an unknown label language", { alt: { ko: "화면", en: "Screen", zh: "界面", ja: "画面" } }, /"alt": unknown key\(s\) "ja"/],
    ["an unknown top-level key", { caption: "x" }, /guide: unknown key\(s\) "caption"/],
    ["an unknown annotation type", { annotations: [{ type: "circle", x: 1, y: 1 }] }, /annotations\[0\]\.type must be one of box, arrow/],
    ["a typo'd annotation key", { annotations: [{ type: "highlight", x: 0, y: 0, w: 10, hh: 10 }] }, /annotations\[0\]: unknown key\(s\) "hh"/],
    ["a box outside the image", { annotations: [{ type: "highlight", x: 150, y: 0, w: 100, h: 10 }] }, /bottom-right \(250, 10\) is outside the 200×100 image/],
    ["an arrow point that isn't [x, y]", { annotations: [{ type: "arrow", from: [1], to: [2, 2] }] }, /annotations\[0\]\.from must be \[x, y\]/],
    ["a callout without n", { annotations: [{ type: "callout", x: 1, y: 1 }], steps: [] }, /annotations\[0\]\.n must be a positive integer/],
    ["a number with no step", { steps: [{ n: 1, text: { ko: "a", en: "a", zh: "a" } }] }, /annotation number 2 has no matching step/],
    ["a step with no annotation", { steps: [...base().steps, { n: 3, text: { ko: "c", en: "c", zh: "c" } }] }, /step 3 has no annotation with n: 3/],
    ["a repeated step number", { steps: [...base().steps, { n: 2, text: { ko: "c", en: "c", zh: "c" } }] }, /step number 2 is used twice/],
  ])("rejects %s with a message naming the guide and field", (_name, overrides, message) => {
    expect(() => validateGuide("demo", base(overrides), IMAGES)).toThrow(/^manual guide "demo": /);
    expect(() => validateGuide("demo", base(overrides), IMAGES)).toThrow(message);
  });
});

describe("loadGuides", () => {
  it("keeps a broken guide's error instead of throwing, keyed by file name", () => {
    const loaded = loadGuides(
      { "./guides/good.json": base(), "./guides/bad.json": base({ width: -1 }) },
      { "./guides/img/shot.png": "/assets/shot.png" },
    );

    expect(loaded.get("good")?.guide?.id).toBe("good");
    expect(loaded.get("bad")?.error).toMatch(/manual guide "bad": "width" must be a positive integer/);
  });
});

describe("bundled guides", () => {
  it("are all valid", () => {
    expect(getGuideIds().length).toBeGreaterThan(0);
    for (const id of getGuideIds()) {
      expect(getGuide(id).error).toBeUndefined();
    }
  });

  it("are referenced only by ids that exist, in every manual language", () => {
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const topic of getAllTopics(lang)) {
        for (const match of topic.body.matchAll(GUIDE_FENCE_RE)) {
          expect(getGuide(match[1]).guide, `${lang}/${topic.id} → ${match[1]}`).toBeDefined();
        }
      }
    }
  });

  it("reports an unknown id as an error, not a throw", () => {
    expect(getGuide("no-such-guide").error).toBe('manual guide "no-such-guide": no file manual/guides/no-such-guide.json');
  });
});

describe("bundled guide files", () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "guides");
  const ids = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.replace(/\.json$/, ""));
  const referencedIds = (lang: (typeof SUPPORTED_LANGUAGES)[number]) =>
    new Map(getAllTopics(lang).map((topic) => [topic.id, [...topic.body.matchAll(GUIDE_FENCE_RE)].map((m) => m[1])]));

  it("each image exists, is at most 200 KB, and has the width/height its JSON declares", () => {
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      const raw = JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8")) as { image: string; width: number; height: number };
      const file = path.join(dir, "img", raw.image);
      expect(statSync(file).size, `${raw.image} size`).toBeLessThanOrEqual(200 * 1024);
      const bytes = readFileSync(file);
      if (raw.image.endsWith(".png")) {
        // PNG signature, then the IHDR chunk: width and height as big-endian u32 at bytes 16 and 20.
        expect(bytes.subarray(1, 4).toString("latin1"), raw.image).toBe("PNG");
        expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], raw.image).toEqual([raw.width, raw.height]);
      }
    }
  });

  it("no image in guides/img/ is left without a guide", () => {
    const used = new Set(
      ids.map((id) => (JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8")) as { image: string }).image),
    );
    expect(readdirSync(path.join(dir, "img")).filter((name) => !used.has(name))).toEqual([]);
  });

  it("every guide is placed in some topic, and each topic places the same guides in ko, en and zh", () => {
    const ko = referencedIds("ko");
    for (const lang of ["en", "zh"] as const) {
      const other = referencedIds(lang);
      for (const [topicId, guides] of ko) {
        expect(other.get(topicId), `${lang}/${topicId} guides`).toEqual(guides);
      }
      for (const [topicId, guides] of other) {
        expect(ko.get(topicId), `ko/${topicId} guides (placed in ${lang})`).toEqual(guides);
      }
    }
    const placed = new Set([...ko.values()].flat());
    expect(ids.filter((id) => !placed.has(id))).toEqual([]);
  });

  it("every localized text (alt, box labels, steps) has non-empty ko, en and zh, and nothing else", () => {
    for (const id of ids) {
      const raw = JSON.parse(readFileSync(path.join(dir, `${id}.json`), "utf8")) as {
        alt: unknown;
        annotations: { label?: unknown }[];
        steps: { text: unknown }[];
      };
      const texts: [string, unknown][] = [
        ["alt", raw.alt],
        ...raw.annotations.flatMap((a, i): [string, unknown][] => (a.label ? [[`annotations[${i}].label`, a.label]] : [])),
        ...raw.steps.map((s, i): [string, unknown] => [`steps[${i}].text`, s.text]),
      ];
      for (const [where, text] of texts) {
        expect(Object.keys(text as object).sort(), `${id} ${where}`).toEqual([...SUPPORTED_LANGUAGES].sort());
        for (const lang of SUPPORTED_LANGUAGES) {
          expect((text as Record<string, string>)[lang].trim(), `${id} ${where}.${lang}`).not.toBe("");
        }
        // zh must be a translation, not a copy of the English or Korean text.
        const { ko, en, zh } = text as Record<string, string>;
        expect(zh, `${id} ${where}.zh`).not.toBe(en);
        expect(zh, `${id} ${where}.zh`).not.toBe(ko);
      }
    }
  });
});
