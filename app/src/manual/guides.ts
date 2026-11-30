import type { ManualLanguage } from "@/i18n";

/**
 * Annotated screenshot guides for the manual: `guides/<id>.json` + an image in `guides/img/`,
 * placed in a topic with a fenced ```guide block (see `render.ts`). Coordinates are in the image's
 * natural pixels; `AnnotatedImage` draws them on an SVG overlay with the same viewBox.
 */

/** Languages guide texts are written in; `zh` reads the English texts until it has its own (`toGuideLanguage`). */
export type GuideLanguage = "ko" | "en";

export function toGuideLanguage(lang: ManualLanguage): GuideLanguage {
  return lang === "ko" ? "ko" : "en";
}

export type LocalizedText = Record<GuideLanguage, string>;

export type GuideAnnotation =
  | { type: "box"; x: number; y: number; w: number; h: number; n?: number; label?: LocalizedText }
  | { type: "arrow"; from: [number, number]; to: [number, number]; n?: number }
  | { type: "underline"; x: number; y: number; w: number }
  | { type: "callout"; x: number; y: number; n: number }
  | { type: "highlight"; x: number; y: number; w: number; h: number };

export interface GuideStep {
  n: number;
  text: LocalizedText;
}

export interface Guide {
  id: string;
  /** Resolved asset URL of the image. */
  src: string;
  width: number;
  height: number;
  alt: LocalizedText;
  annotations: GuideAnnotation[];
  steps: GuideStep[];
}

const LANGS: GuideLanguage[] = ["ko", "en"];

const ALLOWED_KEYS: Record<GuideAnnotation["type"], string[]> = {
  box: ["type", "x", "y", "w", "h", "n", "label"],
  arrow: ["type", "from", "to", "n"],
  underline: ["type", "x", "y", "w"],
  callout: ["type", "x", "y", "n"],
  highlight: ["type", "x", "y", "w", "h"],
};

class GuideError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(value: Record<string, unknown>, allowed: string[], where: string) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new GuideError(`${where}: unknown key(s) ${unknown.map((key) => `"${key}"`).join(", ")}`);
  }
}

function num(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new GuideError(`${where} must be a number`);
  }
  return value;
}

function stepNumber(value: unknown, where: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw new GuideError(`${where} must be a positive integer`);
  }
  return value as number;
}

function localized(value: unknown, where: string): LocalizedText {
  if (!isRecord(value)) {
    throw new GuideError(`${where} must be an object { "ko": …, "en": … }`);
  }
  checkKeys(value, LANGS, where);
  for (const lang of LANGS) {
    if (typeof value[lang] !== "string" || (value[lang] as string).trim() === "") {
      throw new GuideError(`${where}.${lang} must be a non-empty string`);
    }
  }
  return value as LocalizedText;
}

function point(value: unknown, where: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new GuideError(`${where} must be [x, y]`);
  }
  return [num(value[0], `${where}[0]`), num(value[1], `${where}[1]`)];
}

function annotation(raw: unknown, where: string, width: number, height: number): GuideAnnotation {
  if (!isRecord(raw) || typeof raw.type !== "string" || !(raw.type in ALLOWED_KEYS)) {
    throw new GuideError(`${where}.type must be one of ${Object.keys(ALLOWED_KEYS).join(", ")}`);
  }
  const type = raw.type as GuideAnnotation["type"];
  checkKeys(raw, ALLOWED_KEYS[type], where);
  const inside = (x: number, y: number, label: string) => {
    if (x < 0 || y < 0 || x > width || y > height) {
      throw new GuideError(`${where}: ${label} (${x}, ${y}) is outside the ${width}×${height} image`);
    }
  };
  const n = raw.n === undefined ? undefined : stepNumber(raw.n, `${where}.n`);

  switch (type) {
    case "arrow": {
      const from = point(raw.from, `${where}.from`);
      const to = point(raw.to, `${where}.to`);
      inside(...from, "from");
      inside(...to, "to");
      return { type, from, to, n };
    }
    case "callout": {
      const x = num(raw.x, `${where}.x`);
      const y = num(raw.y, `${where}.y`);
      inside(x, y, "point");
      return { type, x, y, n: stepNumber(raw.n, `${where}.n`) };
    }
    case "underline": {
      const x = num(raw.x, `${where}.x`);
      const y = num(raw.y, `${where}.y`);
      const w = num(raw.w, `${where}.w`);
      inside(x, y, "start");
      inside(x + w, y, "end");
      return { type, x, y, w };
    }
    case "box":
    case "highlight": {
      const x = num(raw.x, `${where}.x`);
      const y = num(raw.y, `${where}.y`);
      const w = num(raw.w, `${where}.w`);
      const h = num(raw.h, `${where}.h`);
      if (w <= 0 || h <= 0) {
        throw new GuideError(`${where}: w and h must be positive`);
      }
      inside(x, y, "top-left");
      inside(x + w, y + h, "bottom-right");
      if (type === "highlight") {
        return { type, x, y, w, h };
      }
      const label = raw.label === undefined ? undefined : localized(raw.label, `${where}.label`);
      return { type, x, y, w, h, n, label };
    }
  }
}

/**
 * Validates one guide JSON. Pure (takes the already-resolved image URL map) so tests can feed
 * inline fixtures. Throws an Error naming the guide and the offending field.
 */
export function validateGuide(id: string, raw: unknown, images: Record<string, string>): Guide {
  try {
    if (!isRecord(raw)) {
      throw new GuideError("must be a JSON object");
    }
    checkKeys(raw, ["image", "width", "height", "alt", "annotations", "steps"], "guide");
    if (typeof raw.image !== "string" || !(raw.image in images)) {
      throw new GuideError(
        `"image" must name a file in manual/guides/img/ (got ${JSON.stringify(raw.image)})`,
      );
    }
    const width = stepNumber(raw.width, '"width"');
    const height = stepNumber(raw.height, '"height"');
    const alt = localized(raw.alt, '"alt"');
    if (!Array.isArray(raw.annotations)) {
      throw new GuideError('"annotations" must be an array');
    }
    const annotations = raw.annotations.map((item, i) => annotation(item, `annotations[${i}]`, width, height));

    if (raw.steps !== undefined && !Array.isArray(raw.steps)) {
      throw new GuideError('"steps" must be an array');
    }
    const steps = ((raw.steps as unknown[] | undefined) ?? []).map((item, i): GuideStep => {
      const where = `steps[${i}]`;
      if (!isRecord(item)) {
        throw new GuideError(`${where} must be an object { "n": …, "text": … }`);
      }
      checkKeys(item, ["n", "text"], where);
      return { n: stepNumber(item.n, `${where}.n`), text: localized(item.text, `${where}.text`) };
    });

    const stepNumbers = steps.map((step) => step.n);
    const duplicate = stepNumbers.find((n, i) => stepNumbers.indexOf(n) !== i);
    if (duplicate !== undefined) {
      throw new GuideError(`step number ${duplicate} is used twice`);
    }
    const annotated = new Set(annotations.flatMap((item) => ("n" in item && item.n !== undefined ? [item.n] : [])));
    for (const n of annotated) {
      if (!stepNumbers.includes(n)) {
        throw new GuideError(`annotation number ${n} has no matching step`);
      }
    }
    for (const n of stepNumbers) {
      if (!annotated.has(n)) {
        throw new GuideError(`step ${n} has no annotation with n: ${n}`);
      }
    }

    return { id, src: images[raw.image], width, height, alt, annotations, steps };
  } catch (error) {
    if (error instanceof GuideError) {
      throw new Error(`manual guide "${id}": ${error.message}`);
    }
    throw error;
  }
}

export type GuideLookup = { guide: Guide; error?: undefined } | { guide?: undefined; error: string };

/**
 * Validates every bundled guide. A broken guide does not throw (a bad JSON must not take the whole
 * manual down); its error is kept, logged in dev, and shown in place of the figure. `guides.test.ts`
 * asserts the bundled set has no errors.
 */
export function loadGuides(
  modules: Record<string, unknown>,
  images: Record<string, string>,
): Map<string, GuideLookup> {
  const imagesByName = Object.fromEntries(
    Object.entries(images).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]),
  );
  const result = new Map<string, GuideLookup>();
  for (const [path, raw] of Object.entries(modules)) {
    const id = path.slice(path.lastIndexOf("/") + 1).replace(/\.json$/, "");
    try {
      result.set(id, { guide: validateGuide(id, raw, imagesByName) });
    } catch (error) {
      result.set(id, { error: (error as Error).message });
    }
  }
  return result;
}

const bundled = loadGuides(
  import.meta.glob("./guides/*.json", { eager: true, import: "default" }),
  import.meta.glob("./guides/img/*.{png,webp}", { eager: true, query: "?url", import: "default" }) as Record<
    string,
    string
  >,
);

if (import.meta.env.DEV) {
  for (const lookup of bundled.values()) {
    if (lookup.error) {
      console.error(lookup.error);
    }
  }
}

export function getGuide(id: string): GuideLookup {
  return bundled.get(id) ?? { error: `manual guide "${id}": no file manual/guides/${id}.json` };
}

/** Ids of every bundled guide, valid or not — for tests. */
export function getGuideIds(): string[] {
  return [...bundled.keys()];
}

/** Matches a ```guide fenced block and captures its `id:` line. */
export const GUIDE_FENCE_RE = /^```guide[ \t]*\r?\n[ \t]*id:[ \t]*([^\s]+)[ \t]*\r?\n```[ \t]*$/gm;
