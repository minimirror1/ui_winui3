import MiniSearch from "minisearch";
import type { SupportedLanguage } from "@/i18n";
import { getAllTopics, type Topic } from "./loader";
import { renderTopic, type RenderedHeading } from "./render";
import { expandQuery } from "./synonyms";

const HANGUL_RE = /[가-힣]/;

/** Splits on whitespace/punctuation/symbols — Hangul syllables are `\p{L}`, so words survive whole. */
function tokenize(text: string): string[] {
  return text.split(/[\s\p{P}\p{S}]+/u).filter(Boolean);
}

/**
 * Lowercases every term; Hangul terms longer than 2 characters also index their character
 * bigrams, so a short partial query (e.g. "초기" out of "출고초기화") can still match via a shared
 * bigram, without needing a real Korean morphological tokenizer.
 */
function processTerm(term: string): string[] {
  const lower = term.toLowerCase();
  if (!HANGUL_RE.test(lower) || lower.length <= 2) {
    return [lower];
  }
  const bigrams: string[] = [];
  for (let i = 0; i < lower.length - 1; i += 1) {
    bigrams.push(lower.slice(i, i + 2));
  }
  return [lower, ...bigrams];
}

function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^>\s?\[![A-Z]+(?:\s+[\d.]+)?\]/gm, " ")
    .replace(/^>\s?/gm, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/\{#[^}]+\}/g, "")
    .replace(/[*_~|]/g, "")
    .replace(/^[-+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "");
}

interface IndexedDoc {
  id: string;
  title: string;
  summary: string;
  keywords: string;
  headings: string;
  body: string;
}

interface TopicIndexMeta {
  topic: Topic;
  headings: RenderedHeading[];
}

const metaByLang = new Map<SupportedLanguage, Map<string, TopicIndexMeta>>();
const indexByLang = new Map<SupportedLanguage, MiniSearch<IndexedDoc>>();

function buildIndex(lang: SupportedLanguage): MiniSearch<IndexedDoc> {
  const meta = new Map<string, TopicIndexMeta>();
  metaByLang.set(lang, meta);

  const docs: IndexedDoc[] = getAllTopics(lang).map((topic) => {
    const { headings } = renderTopic(topic.body, lang, topic.title);
    meta.set(topic.id, { topic, headings });
    return {
      id: topic.id,
      title: topic.title,
      summary: topic.summary,
      keywords: topic.keywords.map((keyword) => keyword.word).join(" "),
      headings: headings.map((heading) => heading.text).join(" "),
      body: stripMarkdown(topic.body),
    };
  });

  const index = new MiniSearch<IndexedDoc>({
    idField: "id",
    fields: ["title", "summary", "keywords", "headings", "body"],
    tokenize,
    processTerm,
    searchOptions: {
      prefix: true,
      fuzzy: 0.2,
      boost: { title: 4, keywords: 3, headings: 2, summary: 1, body: 1 },
    },
  });
  index.addAll(docs);
  return index;
}

function getIndex(lang: SupportedLanguage): MiniSearch<IndexedDoc> {
  let index = indexByLang.get(lang);
  if (!index) {
    index = buildIndex(lang);
    indexByLang.set(lang, index);
  }
  return index;
}

function bestHeadingAnchor(meta: TopicIndexMeta, terms: string[]): string | undefined {
  const lowerTerms = terms.map((term) => term.toLowerCase());
  const heading = meta.headings.find((candidate) => {
    const lowerText = candidate.text.toLowerCase();
    return lowerTerms.some((term) => lowerText.includes(term));
  });
  return heading?.id;
}

export interface SearchHit {
  id: string;
  title: string;
  anchor?: string;
  snippet: string;
  score: number;
}

export function searchManual(lang: SupportedLanguage, query: string): SearchHit[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }
  const index = getIndex(lang);
  const meta = metaByLang.get(lang)!;
  return index.search(expandQuery(trimmed)).map((result) => {
    const topicMeta = meta.get(String(result.id))!;
    return {
      id: topicMeta.topic.id,
      title: topicMeta.topic.title,
      anchor: bestHeadingAnchor(topicMeta, result.terms),
      snippet: topicMeta.topic.summary,
      score: result.score,
    };
  });
}
