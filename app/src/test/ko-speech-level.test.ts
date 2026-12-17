import { describe, expect, it } from "vitest";

import ko from "@/i18n/ko.json";

/**
 * Korean UI copy speaks 합니다체/하십시오체 (…없습니다 / …했습니다 / …하시겠습니까? / …해 주십시오), the
 * same level as the in-app manual. A value that ends a sentence in 해요체 (…없어요 / …했어요 / …할까요? /
 * …해 주세요 / …이에요 / …죠) mixes speech levels on the same screen. Labels and noun phrases have no
 * sentence ending and pass.
 *
 * In Korean UI copy a word-final 요 is a 해요체 ending, except for a few nouns (필요, 중요, 소요 …): the
 * check flags any Hangul syllable + 요 (or + 죠) at a sentence end unless the word ends in one of those
 * nouns. That also catches irregular forms (멈춰요, 쉬워요, 달라요, 열려요 …) a suffix list would miss.
 */

/** A sentence end: end of string, punctuation, a closing bracket or quote, or whitespace. */
const SENTENCE_END = String.raw`(?=$|[\s.,!?)\]"'”’:;…])`;

/** A Hangul syllable + 요/죠 at a sentence end; the capture is the last two syllables. */
const INFORMAL_ENDING = new RegExp(String.raw`([가-힣][요죠])${SENTENCE_END}`, "gu");

/** Nouns ending in 요 that are not speech-level endings. */
const NOUNS_ENDING_IN_YO: ReadonlySet<string> = new Set(["필요", "중요", "소요", "주요", "개요", "수요", "강요", "동요"]);

/** A formal sentence ending, used to prove the file still speaks 합니다체. */
const FORMAL_ENDING = new RegExp(String.raw`(습니다|습니까|십시오|니다|니까)${SENTENCE_END}`, "u");

function informalEndings(value: string): string[] {
  return [...value.matchAll(INFORMAL_ENDING)]
    .map((match) => match[1])
    .filter((tail) => !NOUNS_ENDING_IN_YO.has(tail));
}

/** Keys allowed to keep a 해요체 ending. Each entry needs a reason comment. Currently none. */
const ALLOWLIST: readonly string[] = [];

const entries = Object.entries(ko as Record<string, string>);

describe("ko.json speech level", () => {
  it("uses 합니다체, not 해요체, in every value", () => {
    const offenders = entries
      .filter(([key, value]) => !ALLOWLIST.includes(key) && informalEndings(value).length > 0)
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  it("still has many 합니다체 sentences, so the check above cannot pass vacuously", () => {
    const formal = entries.filter(([, value]) => FORMAL_ENDING.test(value)).length;
    expect(formal).toBeGreaterThanOrEqual(400);
  });

  it("detects 해요체 endings at sentence ends, including irregular forms", () => {
    for (const informal of [
      "저장된 목록이 없어요",
      "기록된 트래픽이 없어요.",
      "이동할까요?",
      "다시 시작해 주세요.",
      "최신 버전이에요 — 1.2",
      "저장된 목록이에요\n다음 줄",
      "‘저장해요’",
      "동작을 바로 멈춰요. 계속할까요?",
      "찾기 쉬워요",
      "시간대가 달라요",
      "자동으로 열려요",
      "키는 어디서 받나요?",
      "이제 매장을 고를게요",
      "연결됐네요",
      "그렇죠",
      "시간이 초과됐어요 (HTTP 504)",
    ]) {
      expect(informalEndings(informal), informal).not.toEqual([]);
    }
  });

  it("leaves 합니다체, nouns ending in 요 and mid-word 요 alone", () => {
    for (const formal of [
      "저장된 목록이 없습니다",
      "이동하시겠습니까?",
      "다시 시작해 주십시오.",
      "최신 버전입니다 — 1.2",
      "확인이 필요",
      "확인이 필요합니다",
      "중요",
      "약 3–5분 소요",
      "주요 변경 사항",
      "요약",
      "요청 수",
      "서버 요구 사항 개요",
      "요일",
    ]) {
      expect(informalEndings(formal), formal).toEqual([]);
    }
  });

  it("keeps the allowlist pointing at real keys", () => {
    for (const key of ALLOWLIST) expect(ko).toHaveProperty(key);
  });
});
