import { localeTag, type ManualLanguage } from "@/i18n";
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

/**
 * First character of each pinyin initial letter in zh collation order (the letters below; no
 * pinyin syllable starts with I, U or V). A Han character belongs to the last boundary it sorts
 * at or after — so 串 → C, 继 → J — the usual way Chinese indexes bucket by pinyin.
 */
const PINYIN_BOUNDARIES = "阿八嚓哒妸发旮哈讥咔垃妈拏噢妑七呥仨它屲夕丫帀";
const PINYIN_LETTERS = "ABCDEFGHJKLMNOPQRSTWXYZ";

function pinyinInitial(char: string, collator: Intl.Collator): string | null {
  if (!/\p{Script=Han}/u.test(char) || collator.compare(char, PINYIN_BOUNDARIES[0]) < 0) {
    return null;
  }
  let letter = PINYIN_LETTERS[0];
  for (let i = 1; i < PINYIN_BOUNDARIES.length && collator.compare(char, PINYIN_BOUNDARIES[i]) >= 0; i += 1) {
    letter = PINYIN_LETTERS[i];
  }
  return letter;
}

function groupLabel(keyword: string, lang: ManualLanguage, collator: Intl.Collator): string {
  const first = keyword.trim()[0] ?? "";
  return (
    hangulInitial(first) ??
    (lang === "zh" ? pinyinInitial(first, collator) : null) ??
    (/[a-zA-Z]/.test(first) ? first.toUpperCase() : OTHER_GROUP_LABEL)
  );
}

/** Hangul consonant groups first (dictionary order), then A–Z, then the "기타"/"Other" bucket. */
function groupPriority(label: string): number {
  const hangulIndex = HANGUL_INITIALS.indexOf(label);
  if (hangulIndex >= 0) {
    return hangulIndex;
  }
  return label === OTHER_GROUP_LABEL ? 1000 : 100 + label.charCodeAt(0);
}

/**
 * Collates entries 가나다 (ko) / alphabetically (en) / by pinyin (zh), then buckets them by
 * `groupLabel` — in zh, Han keywords share the A–Z buckets with Latin ones by pinyin initial.
 */
export function groupKeywords(entries: KeywordEntry[], lang: ManualLanguage): KeywordGroup[] {
  const collator = new Intl.Collator(localeTag(lang));
  const sorted = [...entries].sort((a, b) => collator.compare(a.keyword, b.keyword));

  const groups = new Map<string, KeywordEntry[]>();
  for (const entry of sorted) {
    const label = groupLabel(entry.keyword, lang, collator);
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

export function buildKeywordEntries(lang: ManualLanguage): KeywordEntry[] {
  return getAllTopics(lang).flatMap((topic) =>
    topic.keywords.map((keyword) => ({
      keyword: keyword.word,
      topicId: topic.id,
      topicTitle: topic.title,
      anchor: keyword.anchor,
    })),
  );
}
