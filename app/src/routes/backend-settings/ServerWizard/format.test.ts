import { describe, expect, it } from "vitest";
import { euroParticle } from "./format";

describe("euroParticle", () => {
  it.each([
    ["Hangul with a final consonant", "도산 1층", "으로"],
    ["Hangul without a final consonant", "카운터", "로"],
    ["Hangul ending in ㄹ", "서울", "로"],
    ["Latin consonant", "TEST", "으로"],
    ["Latin vowel", "IDEA", "로"],
    ["lowercase vowel y", "lobby", "로"],
    ["digit read ending in ㄹ (칠)", "KIOSK-07", "로"],
    ["digit read without one (이)", "Dosan PC 2", "로"],
    ["digit read with one (삼)", "PC 3", "으로"],
    ["trailing spaces are ignored", "카운터  ", "로"],
    ["a symbol", "PC (A)", "으로"],
    ["empty", "", "으로"],
  ])("%s: %s → %s", (_label, name, particle) => {
    expect(euroParticle(name)).toBe(particle);
  });
});
