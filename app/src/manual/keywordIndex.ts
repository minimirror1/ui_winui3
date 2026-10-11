import type { SupportedLanguage } from "@/i18n";
import { getAllTopics } from "./loader";

export interface KeywordEntry {
  keyword: string;
  topicId: string;
  topicTitle: string;
  anchor?: string;
}

export interface KeywordGroup {
  label: string;
  entries: KeywordEntry[];
}

/** Sentinel group label for keywords that are neither Hangul nor Latin — the UI maps this to `Manual_KeywordOtherGroup`. */
export const OTHER_GROUP_LABEL = "__other__";

const HANGUL_INITIALS = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];

function hangulInitial(char: string): string | null {
  const code = char.codePointAt(0);
  if (code === undefined || code < 0xac00 || code > 0xd7a3) {
    return null;
  }
  return HANGUL_INITIALS[Math.floor((code - 0xac00) / 588)];
}

function groupLabel(keyword: string): string {
  const first = keyword.trim()[0] ?? "";
  return hangulInitial(first) ?? (/[a-zA-Z]/.test(first) ? first.toUpperCase() : OTHER_GROUP_LABEL);
}

/** Hangul consonant groups first (dictionary order), then A–Z, then the "기타"/"Other" bucket. */
function groupPriority(label: string): number {
  const hangulIndex = HANGUL_INITIALS.indexOf(label);
  if (hangulIndex >= 0) {
    return hangulIndex;
  }
  return label === OTHER_GROUP_LABEL ? 1000 : 100 + label.charCodeAt(0);
}

/** Collates entries 가나다 (ko) / alphabetically (en), then buckets them by `groupLabel`. */
export function groupKeywords(entries: KeywordEntry[], lang: SupportedLanguage): KeywordGroup[] {
  const collator = new Intl.Collator(lang === "en" ? "en" : "ko");
  const sorted = [...entries].sort((a, b) => collator.compare(a.keyword, b.keyword));

  const groups = new Map<string, KeywordEntry[]>();
  for (const entry of sorted) {
    const label = groupLabel(entry.keyword);
    const bucket = groups.get(label);
    if (bucket) {
      bucket.push(entry);
    } else {
      groups.set(label, [entry]);
    }
  }

  return [...groups.entries()]
    .sort(([a], [b]) => groupPriority(a) - groupPriority(b))
    .map(([label, groupEntries]) => ({ label, entries: groupEntries }));
}

export function buildKeywordEntries(lang: SupportedLanguage): KeywordEntry[] {
  return getAllTopics(lang).flatMap((topic) =>
    topic.keywords.map((keyword) => ({
      keyword: keyword.word,
      topicId: topic.id,
      topicTitle: topic.title,
      anchor: keyword.anchor,
    })),
  );
}
