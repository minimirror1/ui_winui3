import type { SupportedLanguage } from "@/i18n";
import { parseFrontmatter, type Frontmatter } from "./frontmatter";

export const SECTION_VALUES = ["operate", "setup", "troubleshoot"] as const;
export type Section = (typeof SECTION_VALUES)[number];

/** Screen keys from docs/manual/CONTENT-GUIDE.md — the F1 / `?` → topic mapping M2 will use. */
export const SCREEN_KEYS = [
  "dashboard",
  "setup/connection",
  "setup/server",
  "setup/hours",
  "setup/app",
  "diagnostics/status",
  "diagnostics/serial",
  "diagnostics/server",
  "device/overview",
  "device/power",
  "device/files",
  "device/inspect",
  "release-notes",
] as const;
export type ScreenKey = (typeof SCREEN_KEYS)[number];

/** `index` is reserved for the 색인 route (`/manual-index`) and cannot be used as a topic id. */
export const RESERVED_TOPIC_IDS = ["index"] as const;

export interface TopicKeyword {
  word: string;
  anchor?: string;
}

export interface Topic {
  id: string;
  title: string;
  section: Section;
  order: number;
  parent?: string;
  summary: string;
  since?: string;
  firmware?: string;
  keywords: TopicKeyword[];
  screens: ScreenKey[];
  body: string;
}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

function fail(filename: string, message: string): never {
  throw new Error(`manual topic "${filename}": ${message}`);
}

function asString(data: Record<string, string | string[]>, key: string, filename: string): string | undefined {
  const value = data[key];
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    fail(filename, `"${key}" must be a plain value, not a list`);
  }
  return value;
}

function asList(data: Record<string, string | string[]>, key: string, filename: string): string[] {
  const value = data[key];
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    fail(filename, `"${key}" must be a list ([a, b]), not a plain value`);
  }
  return value;
}

/**
 * Validates and normalizes one topic's frontmatter + body. Pure — takes an already-parsed
 * {@link Frontmatter} so tests can exercise rejection paths with inline fixtures instead of real
 * files (`docs/manual/CONTENT-GUIDE.md`'s field contract).
 */
export function parseTopic({ data, body }: Frontmatter, filename: string): Topic {
  const id = asString(data, "id", filename);
  if (!id) {
    fail(filename, "missing required field 'id'");
  }
  if (!ID_PATTERN.test(id)) {
    fail(filename, `id "${id}" must be kebab-case ASCII`);
  }
  if (id !== filename) {
    fail(filename, `id "${id}" must match the file name`);
  }
  if ((RESERVED_TOPIC_IDS as readonly string[]).includes(id)) {
    fail(filename, `id "${id}" is reserved`);
  }

  const title = asString(data, "title", filename);
  if (!title) {
    fail(filename, "missing required field 'title'");
  }

  const section = asString(data, "section", filename);
  if (!section || !(SECTION_VALUES as readonly string[]).includes(section)) {
    fail(filename, `"section" must be one of ${SECTION_VALUES.join(", ")}`);
  }

  const orderRaw = asString(data, "order", filename);
  const order = orderRaw === undefined ? NaN : Number(orderRaw);
  if (orderRaw === undefined || !Number.isInteger(order)) {
    fail(filename, "\"order\" must be an integer");
  }

  const summary = asString(data, "summary", filename);
  if (!summary) {
    fail(filename, "missing required field 'summary'");
  }

  const parent = asString(data, "parent", filename);

  const since = asString(data, "since", filename);
  if (since !== undefined && !SEMVER_PATTERN.test(since)) {
    fail(filename, `"since" must be a semver "X.Y.Z", got "${since}"`);
  }

  const firmware = asString(data, "firmware", filename);

  const keywords: TopicKeyword[] = asList(data, "keywords", filename).map((entry) => {
    const [word, anchor] = entry.split("#");
    return anchor ? { word, anchor } : { word };
  });

  const screens = asList(data, "screens", filename).map((screen) => {
    if (!(SCREEN_KEYS as readonly string[]).includes(screen)) {
      fail(filename, `unknown screen key "${screen}"`);
    }
    return screen as ScreenKey;
  });

  return {
    id,
    title,
    section: section as Section,
    order,
    parent,
    summary,
    since,
    firmware,
    keywords,
    screens,
    body,
  };
}

function loadLanguage(modules: Record<string, string>, lang: SupportedLanguage): Map<string, Topic> {
  const topics = new Map<string, Topic>();
  for (const [path, raw] of Object.entries(modules)) {
    const filename = path.replace(/^.*\//, "").replace(/\.md$/, "");
    const topic = parseTopic(parseFrontmatter(raw), filename);
    topics.set(topic.id, topic);
  }

  for (const topic of topics.values()) {
    if (topic.parent && !topics.has(topic.parent)) {
      throw new Error(`manual (${lang}) topic "${topic.id}": parent "${topic.parent}" does not exist`);
    }
  }

  const uncovered = SCREEN_KEYS.filter(
    (key) => ![...topics.values()].some((topic) => topic.screens.includes(key)),
  );
  if (uncovered.length > 0) {
    throw new Error(`manual (${lang}): no topic claims screen key(s): ${uncovered.join(", ")}`);
  }

  return topics;
}

function validateParity(ko: Map<string, Topic>, en: Map<string, Topic>): void {
  const koIds = [...ko.keys()].sort();
  const enIds = [...en.keys()].sort();
  const onlyInKo = koIds.filter((id) => !en.has(id));
  const onlyInEn = enIds.filter((id) => !ko.has(id));
  if (onlyInKo.length > 0 || onlyInEn.length > 0) {
    throw new Error(`manual: ko/en topic ids differ — onlyInKo: ${onlyInKo}, onlyInEn: ${onlyInEn}`);
  }

  for (const id of koIds) {
    const a = ko.get(id)!;
    const b = en.get(id)!;
    const fields: (keyof Topic)[] = ["section", "parent", "order", "since", "screens"];
    for (const field of fields) {
      const left = JSON.stringify(a[field]);
      const right = JSON.stringify(b[field]);
      if (left !== right) {
        throw new Error(`manual topic "${id}": "${field}" differs between ko (${left}) and en (${right})`);
      }
    }
  }
}

const koModules = import.meta.glob("./ko/*.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;
const enModules = import.meta.glob("./en/*.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

const TOPICS_BY_LANG: Record<SupportedLanguage, Map<string, Topic>> = {
  ko: loadLanguage(koModules, "ko"),
  en: loadLanguage(enModules, "en"),
};

validateParity(TOPICS_BY_LANG.ko, TOPICS_BY_LANG.en);

export function getAllTopics(lang: SupportedLanguage): Topic[] {
  return [...TOPICS_BY_LANG[lang].values()];
}

export function getTopic(lang: SupportedLanguage, id: string): Topic | undefined {
  return TOPICS_BY_LANG[lang].get(id);
}

/** M2's F1 / `?` entry point — lowest `order` wins when several topics claim the same screen. */
export function getTopicForScreen(lang: SupportedLanguage, screenKey: ScreenKey): Topic | undefined {
  const candidates = getAllTopics(lang).filter((topic) => topic.screens.includes(screenKey));
  candidates.sort((a, b) => a.order - b.order);
  return candidates[0];
}
