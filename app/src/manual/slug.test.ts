import { describe, expect, it } from "vitest";
import { dedupeSlug, slugify } from "./slug";

describe("slugify", () => {
  it("lowercases and hyphenates ASCII text", () => {
    expect(slugify("Supported Ports")).toBe("supported-ports");
  });

  it("keeps Hangul characters", () => {
    expect(slugify("연결하기")).toBe("연결하기");
  });

  it("hyphenates spaces between Hangul words and strips punctuation", () => {
    expect(slugify("장치가 응답 없음일 때!")).toBe("장치가-응답-없음일-때");
  });

  it("strips stray markdown emphasis markers", () => {
    expect(slugify("**굵게** 강조")).toBe("굵게-강조");
  });
});

describe("dedupeSlug", () => {
  it("keeps the first occurrence of a base slug unchanged", () => {
    const used = new Map<string, number>();
    expect(dedupeSlug("설정", used)).toBe("설정");
  });

  it("appends -2, -3, ... for repeats, in order", () => {
    const used = new Map<string, number>();
    expect(dedupeSlug("설정", used)).toBe("설정");
    expect(dedupeSlug("설정", used)).toBe("설정-2");
    expect(dedupeSlug("설정", used)).toBe("설정-3");
  });

  it("tracks separate bases independently", () => {
    const used = new Map<string, number>();
    expect(dedupeSlug("a", used)).toBe("a");
    expect(dedupeSlug("b", used)).toBe("b");
    expect(dedupeSlug("a", used)).toBe("a-2");
  });
});
