import { describe, expect, it } from "vitest";
import en from "@/i18n/en.json";
import ko from "@/i18n/ko.json";
import { MESSAGE_CODES, isMessageCode, messageCodeKey } from "./MessageCode";

/**
 * Every `MessageCode` Rust can emit (mirrored in `MessageCode.ts`, which
 * `crates/acc-protocol/tests/message_codes.rs` keeps in step with the enum) must render in both
 * languages, with the same placeholders — a Rust code without strings would show the raw key.
 */

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

describe("MessageCode strings", () => {
  it("has a non-empty ko and en string for every code", () => {
    const missing = MESSAGE_CODES.flatMap((code) => {
      const key = messageCodeKey(code);
      return [
        ...((ko as Record<string, string>)[key]?.trim() ? [] : [`ko ${key}`]),
        ...((en as Record<string, string>)[key]?.trim() ? [] : [`en ${key}`]),
      ];
    });
    expect(missing).toEqual([]);
  });

  it("uses the same placeholders in ko and en", () => {
    for (const code of MESSAGE_CODES) {
      const key = messageCodeKey(code);
      expect(placeholders((ko as Record<string, string>)[key]), key).toEqual(
        placeholders((en as Record<string, string>)[key]),
      );
    }
  });

  it("keeps no orphan MessageCode_ strings", () => {
    for (const bundle of [ko, en] as Record<string, string>[]) {
      const orphans = Object.keys(bundle)
        .filter((key) => key.startsWith("MessageCode_"))
        .filter((key) => !isMessageCode(key.slice("MessageCode_".length)));
      expect(orphans).toEqual([]);
    }
  });

  it("recognises only listed codes", () => {
    expect(MESSAGE_CODES.length).toBe(new Set(MESSAGE_CODES).size);
    expect(isMessageCode("compare.allMatch")).toBe(true);
    expect(isMessageCode("compare.unknown")).toBe(false);
    expect(isMessageCode(null)).toBe(false);
  });
});
