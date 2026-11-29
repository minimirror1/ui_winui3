import { describe, expect, it } from "vitest";

import ko from "@/i18n/ko.json";

/**
 * Korean UI copy speaks 해요체 (…없어요 / …했어요 / …할까요? / …해 주세요). A value that ends a
 * sentence in 합니다체/하십시오체 (…습니다 / …습니까 / …십시오 / …입니다 / …됩니다 / …합니다) mixes
 * speech levels on the same screen. Labels and noun phrases have no sentence ending and pass.
 */

/** A formal ending at a sentence end: end of string, punctuation, a closing quote, or whitespace. */
const FORMAL_ENDING = /(습니다|습니까|십시오|입니다|됩니다|합니다)(?=$|[\s.,!?)"'”’:;…])/u;

/** Keys allowed to keep a formal ending. Each entry needs a reason comment. Currently none. */
const ALLOWLIST: readonly string[] = [];

describe("ko.json speech level", () => {
  it("uses 해요체, not 합니다체/하십시오체, in every value", () => {
    const offenders = Object.entries(ko as Record<string, string>)
      .filter(([key, value]) => !ALLOWLIST.includes(key) && FORMAL_ENDING.test(value))
      .map(([key, value]) => `${key}: ${value}`);
    expect(offenders).toEqual([]);
  });

  it("detects formal endings at sentence ends and leaves 해요체 and mid-word matches alone", () => {
    for (const formal of [
      "저장된 목록이 없습니다",
      "기록된 트래픽이 없습니다.",
      "이동하시겠습니까?",
      "다시 시작하십시오.",
      "최신 버전입니다 — 1.2",
      "표시됩니다\n다음 줄",
      "‘저장합니다’",
    ]) {
      expect(FORMAL_ENDING.test(formal), formal).toBe(true);
    }
    for (const polite of [
      "저장된 목록이 없어요",
      "이동할까요?",
      "다시 시작해 주세요.",
      "최신 버전이에요",
      "입니다만", // not a sentence end
    ]) {
      expect(FORMAL_ENDING.test(polite), polite).toBe(false);
    }
  });

  it("keeps the allowlist pointing at real keys", () => {
    for (const key of ALLOWLIST) expect(ko).toHaveProperty(key);
  });
});
