import type { ManualLanguage } from "@/i18n";
import { getGuide, GUIDE_FENCE_RE, toGuideLanguage } from "./guides";
import { getAllTopics, type Topic } from "./loader";
import { renderTopic } from "./render";
import { foldText, makeSnippet } from "./highlight";
import { synonymVariants } from "./synonyms";

/**
 * Manual search over a per-language, lazily built (then cached) index of every topic's title,
 * frontmatter keywords, and each h2/h3 section's heading + body text — all folded (NFC, accents
 * stripped, lowercased) up front, so a keystroke only runs substring scans over ~280 KB of text.
 *
 * Every query word must occur in a section (or its topic's title/keywords). Per word, each field
 * it occurs in adds its tier weight — the tiers are orders of magnitude apart, so a title match
 * always outranks a keyword match, which outranks a heading match, which outranks body text.
 * Synonym variants (`synonyms.ts`) and, for an unknown Latin word, close vocabulary words (typos)
 * score at a discount. Chinese has no spaces: when a query finds nothing, a run of 4+ Han characters
 * is retried as its two-character words (「固件更新」 → 固件 + 更新), which the text may not have
 * side by side. If the current language still finds nothing, the other language's manual (English for ko/zh, Korean
 * for en) is searched and its hits are mapped to the same topic/section here (`viaOtherLang`).
 */

const TIER = { title: 1000, keyword: 100, heading: 10, body: 1 } as const;
/** A keyword equal to the whole query names its section outright — beats sibling sections of the same topic. */
const EXACT_KEYWORD_BONUS = 50;
const SYNONYM_WEIGHT = 0.6;
const TYPO_WEIGHT = 0.5;
const OTHER_LANG_WEIGHT = 0.3;

const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const COMPAT_INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

/** Splits on whitespace/punctuation/symbols — Hangul syllables are `\p{L}`, so words survive whole. */
function tokenize(text: string): string[] {
  return text.split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
}

function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/^#\s.*$/gm, " ")
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/gm, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^>\s?\[![A-Z]+(?:\s+[\d.]+)?\]/gm, " ")
    .replace(/^>\s?/gm, "")
    .replace(/\{#[^}]+\}/g, "")
    .replace(/[*_~|]/g, "")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface SectionEntry {
  /** `undefined` for the text before the first heading. */
  anchor?: string;
  heading?: string;
  text: string;
  foldedHeading: string;
  foldedText: string;
}

interface TopicEntry {
  topic: Topic;
  foldedTitle: string;
  keywords: { folded: string; anchor?: string }[];
  sections: SectionEntry[];
  foldedAll: string;
}

interface LangIndex {
  topics: TopicEntry[];
  byId: Map<string, TopicEntry>;
  foldedAll: string;
  vocabulary: string[];
}

const HEADING_LINE_RE = /^#{2,3}[ \t]+(.*?)(?:[ \t]*\{#([^}]+)\})?[ \t]*$/;

/** Splits the body at its h2/h3 lines, resolving each to the anchor `renderTopic` gives it. */
function splitSections(topic: Topic, lang: ManualLanguage): SectionEntry[] {
  const unusedRendered = [...renderTopic(topic.body, lang, topic.title).headings];
  const raw: { anchor?: string; heading?: string; lines: string[] }[] = [{ lines: [] }];
  // A ```guide block is indexed as its step texts, not as its `id:` line.
  const body = topic.body.replace(GUIDE_FENCE_RE, (_, id: string) =>
    (getGuide(id).guide?.steps ?? []).map((step) => step.text[toGuideLanguage(lang)]).join("\n"),
  );
  for (const line of body.split(/\r?\n/)) {
    const match = HEADING_LINE_RE.exec(line);
    if (!match) {
      raw[raw.length - 1].lines.push(line);
      continue;
    }
    const heading = stripMarkdown(match[1]);
    const index = unusedRendered.findIndex((rendered) =>
      match[2] ? rendered.id === match[2].trim() : rendered.text === heading,
    );
    const anchor = index >= 0 ? unusedRendered.splice(index, 1)[0].id : match[2]?.trim();
    raw.push({ anchor, heading, lines: [] });
  }
  return raw.map(({ anchor, heading, lines }) => {
    const text = stripMarkdown(lines.join("\n"));
    return { anchor, heading, text, foldedHeading: foldText(heading ?? ""), foldedText: foldText(text) };
  });
}

function buildIndex(lang: ManualLanguage): LangIndex {
  const topics = getAllTopics(lang).map((topic): TopicEntry => {
    const sections = splitSections(topic, lang);
    const keywords = topic.keywords.map((keyword) => ({ folded: foldText(keyword.word), anchor: keyword.anchor }));
    const foldedTitle = foldText(topic.title);
    const foldedAll = [
      foldedTitle,
      ...keywords.map((keyword) => keyword.folded),
      ...sections.flatMap((section) => [section.foldedHeading, section.foldedText]),
    ].join("\n");
    return { topic, foldedTitle, keywords, sections, foldedAll };
  });
  const foldedAll = topics.map((entry) => entry.foldedAll).join("\n");
  const vocabulary = [...new Set(tokenize(foldedAll).filter((token) => /^[a-z0-9]{3,}$/.test(token)))];
  return { topics, byId: new Map(topics.map((entry) => [entry.topic.id, entry])), foldedAll, vocabulary };
}

const indexByLang = new Map<ManualLanguage, LangIndex>();

function getIndex(lang: ManualLanguage): LangIndex {
  let index = indexByLang.get(lang);
  if (!index) {
    index = buildIndex(lang);
    indexByLang.set(lang, index);
  }
  return index;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A Hangul syllable still being composed matches every syllable it can grow into: 「가」 (no final
 * consonant) → 가–갛, a lone initial 「ㄱ」 → every syllable starting with ㄱ.
 */
function partialSyllableClass(char: string): string | null {
  const code = char.charCodeAt(0);
  if (code >= HANGUL_FIRST && code <= HANGUL_LAST && (code - HANGUL_FIRST) % 28 === 0) {
    return `[${char}-${String.fromCharCode(code + 27)}]`;
  }
  const initial = COMPAT_INITIALS.indexOf(char);
  if (initial < 0) {
    return null;
  }
  const first = HANGUL_FIRST + initial * 588;
  return `[${char}${String.fromCharCode(first)}-${String.fromCharCode(first + 587)}]`;
}

interface Matcher {
  word: string;
  /** Set when the word ends in a syllable still being typed (see `partialSyllableClass`). */
  regex?: RegExp;
}

function makeMatcher(word: string, partialLast: boolean): Matcher {
  const syllableClass = partialLast ? partialSyllableClass(word.slice(-1)) : null;
  return syllableClass ? { word, regex: new RegExp(escapeRegExp(word.slice(0, -1)) + syllableClass, "g") } : { word };
}

function countIn(matcher: Matcher, text: string): number {
  if (matcher.regex) {
    return text.match(matcher.regex)?.length ?? 0;
  }
  let count = 0;
  for (let at = text.indexOf(matcher.word); at >= 0; at = text.indexOf(matcher.word, at + matcher.word.length)) {
    count += 1;
  }
  return count;
}

function surfacesIn(matcher: Matcher, text: string): string[] {
  if (matcher.regex) {
    return [...new Set(text.match(matcher.regex) ?? [])];
  }
  return text.includes(matcher.word) ? [matcher.word] : [];
}

function scoreSection(entry: TopicEntry, section: SectionEntry, matchers: Matcher[]): number {
  const phrase = matchers.map((matcher) => matcher.word).join(" ");
  const keywords = entry.keywords.filter((keyword) => !keyword.anchor || keyword.anchor === section.anchor);
  let total = keywords.some((keyword) => keyword.folded === phrase) ? EXACT_KEYWORD_BONUS : 0;
  for (const matcher of matchers) {
    let wordScore = 0;
    if (countIn(matcher, entry.foldedTitle) > 0) {
      wordScore += TIER.title;
    }
    if (keywords.some((keyword) => countIn(matcher, keyword.folded) > 0)) {
      wordScore += TIER.keyword;
    }
    if (countIn(matcher, section.foldedHeading) > 0) {
      wordScore += TIER.heading;
    }
    const bodyCount = countIn(matcher, section.foldedText);
    if (bodyCount > 0) {
      wordScore += TIER.body + Math.min(bodyCount - 1, 4) * 0.1;
    }
    if (wordScore === 0) {
      return 0;
    }
    total += wordScore;
  }
  return total;
}

/**
 * The query with each run of 4+ Han characters cut into two-character pieces (an odd last character
 * joins the last piece: 「串口监视器」 → 串口 + 监视器) — most Chinese UI terms are two-character
 * words. `null` when no word was cut.
 */
function hanSplitVariant(words: string[]): string[] | null {
  let cut = false;
  const pieces = words.flatMap((word) => {
    if (word.length < 4 || !/^\p{Script=Han}+$/u.test(word)) {
      return [word];
    }
    cut = true;
    const parts: string[] = [];
    for (let at = 0; at < word.length; at += 2) {
      parts.push(word.slice(at, at + 2));
    }
    if (parts[parts.length - 1].length === 1) {
      parts[parts.length - 2] += parts.pop();
    }
    return parts;
  });
  return cut ? pieces : null;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/** Variants replacing one unknown Latin word (≥4 letters) with up to 3 vocabulary words a typo away. */
function typoVariants(words: string[], index: LangIndex): string[][] {
  return words.flatMap((word, position) => {
    if (!/^[a-z0-9]{4,}$/.test(word) || index.foldedAll.includes(word)) {
      return [];
    }
    const maxDistance = word.length >= 8 ? 2 : 1;
    return index.vocabulary
      .filter((candidate) => Math.abs(candidate.length - word.length) <= maxDistance)
      .map((candidate) => ({ candidate, distance: editDistance(word, candidate) }))
      .filter(({ distance }) => distance <= maxDistance)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3)
      .map(({ candidate }) => words.map((other, i) => (i === position ? candidate : other)));
  });
}

export interface SearchHit {
  id: string;
  title: string;
  /** Heading id of the best-matching section; absent when the topic's intro matched best. */
  anchor?: string;
  heading?: string;
  /** Plain text around the first match (or the topic summary) — render via `highlightFragments`. */
  snippet: string;
  /** Folded surface forms that matched in this topic — what to highlight. */
  terms: string[];
  score: number;
  /** Found only through the other language's manual (the hit itself is in the current language). */
  viaOtherLang: boolean;
}

function searchIndex(index: LangIndex, query: string, splitHan = false): SearchHit[] {
  const foldedQuery = tokenize(foldText(query)).join(" ");
  if (!foldedQuery) {
    return [];
  }
  const words = foldedQuery.split(" ");
  const hanSplit = splitHan ? hanSplitVariant(words) : null;
  const variants: { matchers: Matcher[]; weight: number }[] = [
    { matchers: words.map((word, i) => makeMatcher(word, i === words.length - 1)), weight: 1 },
    ...(hanSplit ? [{ matchers: hanSplit.map((word) => makeMatcher(word, false)), weight: 1 }] : []),
    ...synonymVariants(foldedQuery).map((variant) => ({
      matchers: tokenize(variant).map((word) => makeMatcher(word, false)),
      weight: SYNONYM_WEIGHT,
    })),
    ...typoVariants(words, index).map((variant) => ({
      matchers: variant.map((word) => makeMatcher(word, false)),
      weight: TYPO_WEIGHT,
    })),
  ];

  const hits: SearchHit[] = [];
  for (const entry of index.topics) {
    let best: { score: number; section: SectionEntry } | null = null;
    // Every variant that matched somewhere here — so a synonym's words get highlighted too.
    const matchedMatchers: Matcher[] = [];
    for (const { matchers, weight } of variants) {
      let matched = false;
      for (const section of entry.sections) {
        const score = scoreSection(entry, section, matchers) * weight;
        matched ||= score > 0;
        if (score > (best?.score ?? 0)) {
          best = { score, section };
        }
      }
      if (matched) {
        matchedMatchers.push(...matchers);
      }
    }
    if (!best) {
      continue;
    }
    const terms = [...new Set(matchedMatchers.flatMap((matcher) => surfacesIn(matcher, entry.foldedAll)))];
    hits.push({
      id: entry.topic.id,
      title: entry.topic.title,
      anchor: best.section.anchor,
      heading: best.section.heading,
      snippet: makeSnippet(best.section.text, terms) ?? entry.topic.summary,
      terms,
      score: best.score,
      viaOtherLang: false,
    });
  }
  return hits.sort((a, b) => b.score - a.score);
}

function leadingText(text: string, maxLength = 110): string {
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
}

export function searchManual(lang: ManualLanguage, query: string): SearchHit[] {
  const index = getIndex(lang);
  let hits = searchIndex(index, query);
  if (hits.length === 0 && /\p{Script=Han}{4}/u.test(query)) {
    hits = searchIndex(index, query, true);
  }
  if (hits.length > 0 || !query.trim()) {
    return hits;
  }
  return searchIndex(getIndex(lang === "en" ? "ko" : "en"), query).flatMap((foreign) => {
    const entry = index.byId.get(foreign.id);
    if (!entry) {
      return [];
    }
    const section = entry.sections.find((candidate) => candidate.anchor && candidate.anchor === foreign.anchor);
    return [
      {
        id: entry.topic.id,
        title: entry.topic.title,
        anchor: section?.anchor,
        heading: section?.heading,
        snippet: leadingText(section?.text || entry.topic.summary),
        terms: [],
        score: foreign.score * OTHER_LANG_WEIGHT,
        viaOtherLang: true,
      },
    ];
  });
}

/** `?h=` jumps to the section, `?q=` asks the topic page to highlight the terms. */
export function searchHitPath(hit: SearchHit, query: string): string {
  const params = new URLSearchParams();
  if (hit.anchor) {
    params.set("h", hit.anchor);
  }
  params.set("q", query.trim());
  return `/manual/${hit.id}?${params.toString()}`;
}

/** What to highlight inside topic `topicId` for a search `query` (the `?q=` the result link carried). */
export function highlightTermsForTopic(lang: ManualLanguage, query: string, topicId: string): string[] {
  return searchManual(lang, query).find((hit) => hit.id === topicId)?.terms ?? [];
}
