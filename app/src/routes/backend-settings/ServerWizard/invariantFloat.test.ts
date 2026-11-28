import { describe, expect, it } from "vitest";
import { parseInvariantFloat } from "./invariantFloat";

describe("parseInvariantFloat", () => {
  it("parses a plain decimal", () => {
    expect(parseInvariantFloat("37.5665")).toBe(37.5665);
  });

  it("accepts a leading sign and trims whitespace", () => {
    expect(parseInvariantFloat("  -122.3 ")).toBe(-122.3);
    expect(parseInvariantFloat("+10")).toBe(10);
  });

  it("accepts an integer with no decimal point", () => {
    expect(parseInvariantFloat("37")).toBe(37);
  });

  it("accepts a leading-dot decimal", () => {
    expect(parseInvariantFloat(".5")).toBe(0.5);
  });

  it("rejects blank input — unlike bare Number(), which treats '' as 0", () => {
    expect(parseInvariantFloat("")).toBeNull();
    expect(parseInvariantFloat("   ")).toBeNull();
  });

  it("rejects a comma decimal separator", () => {
    expect(parseInvariantFloat("37,5665")).toBeNull();
  });

  it("rejects trailing garbage — unlike bare parseFloat(), which stops at the first non-digit", () => {
    expect(parseInvariantFloat("12abc")).toBeNull();
  });

  it("rejects more than one decimal point", () => {
    expect(parseInvariantFloat("1.2.3")).toBeNull();
  });
});
