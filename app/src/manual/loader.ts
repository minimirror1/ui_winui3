import type { ManualLanguage } from "@/i18n";
import { parseFrontmatter, type Frontmatter } from "./frontmatter";
import { renderTopic } from "./render";

export const SECTION_VALUES = ["operate", "setup", "troubleshoot"] as const;
export type Section = (typeof SECTION_VALUES)[number];

/** Screen keys from docs/manual/CONTENT-GUIDE.md — the F1 / `?` → topic mapping M2 will use. */
export const SCREEN_KEYS = [
  "dashboard",
  "setup/connection",
  "setup/server",
  "setup/hours",
  "setup/app",
  "setup/wallpaper",
  "setup/lan-web",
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

function loadLanguage(modules: Record<string, string>, lang: ManualLanguage): Map<string, Topic> {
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

const MANUAL_LINK_RE = /\]\(manual:([a-z0-9-]+)(?:#([^\s)]+))?\)/g;
const SAME_TOPIC_ANCHOR_RE = /\]\(#([^\s)]+)\)/g;

/**
 * Validates every keyword `#anchor`, `](#anchor)` and `manual:topic(#anchor)` link in a language's
 * topics: keyword anchors and same-topic `](#anchor)` links must resolve to a heading in their own
 * topic; link targets must be a real topic id, and a link's `#anchor` must resolve to a heading in
 * *that* topic. `headingsByTopic` is precomputed (via {@link renderTopic}) rather than taken as
 * markdown, so tests can exercise this with inline fixtures instead of real content.
 */
export function validateAnchors(
  topics: Map<string, Topic>,
  headingsByTopic: Map<string, Set<string>>,
  lang: ManualLanguage,
): void {
  for (const topic of topics.values()) {
    for (const keyword of topic.keywords) {
      if (keyword.anchor && !headingsByTopic.get(topic.id)?.has(keyword.anchor)) {
        throw new Error(
          `manual (${lang}) topic "${topic.id}": keyword "${keyword.word}" anchor "#${keyword.anchor}" does not match a heading`,
        );
      }
    }

    for (const [, anchor] of topic.body.matchAll(SAME_TOPIC_ANCHOR_RE)) {
      if (!headingsByTopic.get(topic.id)?.has(anchor)) {
        throw new Error(
          `manual (${lang}) topic "${topic.id}": link "#${anchor}" does not match a heading in this topic`,
        );
      }
    }

    for (const match of topic.body.matchAll(MANUAL_LINK_RE)) {
      const [, targetId, anchor] = match;
      if (!topics.has(targetId)) {
        throw new Error(`manual (${lang}) topic "${topic.id}": links to unknown topic "${targetId}"`);
      }
      if (anchor && !headingsByTopic.get(targetId)?.has(anchor)) {
        throw new Error(
          `manual (${lang}) topic "${topic.id}": link "manual:${targetId}#${anchor}" does not match a heading in "${targetId}"`,
        );
      }
    }
  }
}

/** Validates that every shared topic id has the exact same set of heading anchors in `ko` and `other`. */
export function validateHeadingParity(
  koHeadings: Map<string, Set<string>>,
  otherHeadings: Map<string, Set<string>>,
  topicIds: Iterable<string>,
  otherLang: ManualLanguage = "en",
): void {
  for (const id of topicIds) {
    const koSet = koHeadings.get(id) ?? new Set<string>();
    const otherSet = otherHeadings.get(id) ?? new Set<string>();
    const onlyInKo = [...koSet].filter((anchor) => !otherSet.has(anchor)).sort();
    const onlyInOther = [...otherSet].filter((anchor) => !koSet.has(anchor)).sort();
    if (onlyInKo.length > 0 || onlyInOther.length > 0) {
      throw new Error(
        `manual topic "${id}": heading anchors differ between ko (${onlyInKo}) and ${otherLang} (${onlyInOther})`,
      );
    }
  }
}

function buildHeadingsByTopic(topics: Map<string, Topic>, lang: ManualLanguage): Map<string, Set<string>> {
  const headings = new Map<string, Set<string>>();
  for (const topic of topics.values()) {
    headings.set(
      topic.id,
      new Set(renderTopic(topic.body, lang, topic.title).headings.map((heading) => heading.id)),
    );
  }
  return headings;
}

function validateParity(ko: Map<string, Topic>, other: Map<string, Topic>, otherLang: ManualLanguage): void {
  const koIds = [...ko.keys()].sort();
  const otherIds = [...other.keys()].sort();
  const onlyInKo = koIds.filter((id) => !other.has(id));
  const onlyInOther = otherIds.filter((id) => !ko.has(id));
  if (onlyInKo.length > 0 || onlyInOther.length > 0) {
    throw new Error(
      `manual: ko/${otherLang} topic ids differ — onlyInKo: ${onlyInKo}, onlyIn${otherLang}: ${onlyInOther}`,
    );
  }

  for (const id of koIds) {
    const a = ko.get(id)!;
    const b = other.get(id)!;
    const fields: (keyof Topic)[] = ["section", "parent", "order", "since", "screens"];
    for (const field of fields) {
      const left = JSON.stringify(a[field]);
      const right = JSON.stringify(b[field]);
      if (left !== right) {
        throw new Error(`manual topic "${id}": "${field}" differs between ko (${left}) and ${otherLang} (${right})`);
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

const zhModules = import.meta.glob("./zh/*.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

const TOPICS_BY_LANG: Record<ManualLanguage, Map<string, Topic>> = {
  ko: loadLanguage(koModules, "ko"),
  en: loadLanguage(enModules, "en"),
  zh: loadLanguage(zhModules, "zh"),
};

validateParity(TOPICS_BY_LANG.ko, TOPICS_BY_LANG.en, "en");
validateParity(TOPICS_BY_LANG.ko, TOPICS_BY_LANG.zh, "zh");

const HEADINGS_BY_LANG: Record<ManualLanguage, Map<string, Set<string>>> = {
  ko: buildHeadingsByTopic(TOPICS_BY_LANG.ko, "ko"),
  en: buildHeadingsByTopic(TOPICS_BY_LANG.en, "en"),
  zh: buildHeadingsByTopic(TOPICS_BY_LANG.zh, "zh"),
};

validateAnchors(TOPICS_BY_LANG.ko, HEADINGS_BY_LANG.ko, "ko");
validateAnchors(TOPICS_BY_LANG.en, HEADINGS_BY_LANG.en, "en");
validateAnchors(TOPICS_BY_LANG.zh, HEADINGS_BY_LANG.zh, "zh");
validateHeadingParity(HEADINGS_BY_LANG.ko, HEADINGS_BY_LANG.en, TOPICS_BY_LANG.ko.keys(), "en");
validateHeadingParity(HEADINGS_BY_LANG.ko, HEADINGS_BY_LANG.zh, TOPICS_BY_LANG.ko.keys(), "zh");

export function getAllTopics(lang: ManualLanguage): Topic[] {
  return [...TOPICS_BY_LANG[lang].values()];
}

export function getTopic(lang: ManualLanguage, id: string): Topic | undefined {
  return TOPICS_BY_LANG[lang].get(id);
}

/** M2's F1 / `?` entry point — lowest `order` wins when several topics claim the same screen. */
export function getTopicForScreen(lang: ManualLanguage, screenKey: ScreenKey): Topic | undefined {
  const candidates = getAllTopics(lang).filter((topic) => topic.screens.includes(screenKey));
  candidates.sort((a, b) => a.order - b.order);
  return candidates[0];
}
