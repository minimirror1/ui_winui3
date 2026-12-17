import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Drift guard: keeps Rust outcome codes, the TS switch, and both i18n files in sync.
 *
 * Four assertions:
 *  (1) Every outcome code in Rust production code is handled in motionResultText.ts and has
 *      DeviceDetail_Motion_<code> keys in both ko.json and en.json.
 *  (2) Every case in motionResultText.ts exists in the Rust source (no dead mapping).
 *  (3) Every MotionPushDto / MotionPullDto / MotionFileListingDto struct literal sets
 *      `outcome: Some(...)`, never `outcome: None` and never omits the field.
 *  (4) `pushUnconfirmed` wording never says the file WAS saved nor flatly 'not stored';
 *      `pushNotStored` wording never claims saved.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
// MotionTab/ → device-detail/ → routes/ → src/ → app/
const APP_DIR = path.resolve(HERE, "../../../../");

const rustSrc = readFileSync(
  path.join(APP_DIR, "src-tauri/src/commands/motion_files.rs"),
  "utf8"
);
const tsSrc = readFileSync(path.join(HERE, "motionResultText.ts"), "utf8");
const ko = JSON.parse(
  readFileSync(path.join(APP_DIR, "src/i18n/ko.json"), "utf8")
) as Record<string, string>;
const en = JSON.parse(
  readFileSync(path.join(APP_DIR, "src/i18n/en.json"), "utf8")
) as Record<string, string>;

// Strip #[cfg(test)] and everything after so we only examine production code.
const prodCode = rustSrc.split("#[cfg(test)]")[0];

// All quoted string literals in production code that start with push/pull/listing.
// These are the outcome codes assigned to MotionPushDto / MotionPullDto / MotionFileListingDto.
const rustCodes = new Set(
  [...prodCode.matchAll(/"((?:push|pull|listing)[A-Za-z]+)"/g)].map((m) => m[1])
);

// All case labels in motionResultText.ts that start with push/pull/listing.
const tsCases = new Set(
  [...tsSrc.matchAll(/case\s+"((?:push|pull|listing)[A-Za-z]+)"/g)].map((m) => m[1])
);

describe("motion outcome codes — drift guard", () => {
  describe("(1) Rust → TS + i18n", () => {
    it("every Rust outcome code has a matching case in motionResultText.ts", () => {
      for (const code of rustCodes) {
        expect(
          tsCases.has(code),
          `Rust code "${code}" has no case in motionResultText.ts`
        ).toBe(true);
      }
    });

    it("every Rust outcome code has DeviceDetail_Motion_<code> in ko.json", () => {
      for (const code of rustCodes) {
        expect(
          Object.prototype.hasOwnProperty.call(ko, `DeviceDetail_Motion_${code}`),
          `ko.json missing "DeviceDetail_Motion_${code}"`
        ).toBe(true);
      }
    });

    it("every Rust outcome code has DeviceDetail_Motion_<code> in en.json", () => {
      for (const code of rustCodes) {
        expect(
          Object.prototype.hasOwnProperty.call(en, `DeviceDetail_Motion_${code}`),
          `en.json missing "DeviceDetail_Motion_${code}"`
        ).toBe(true);
      }
    });
  });

  describe("(2) TS → Rust (no dead cases)", () => {
    it("every case in motionResultText.ts exists in Rust production code", () => {
      for (const code of tsCases) {
        expect(
          rustCodes.has(code),
          `TS case "${code}" in motionResultText.ts has no matching outcome code in motion_files.rs`
        ).toBe(true);
      }
    });
  });

  describe("(3) every DTO struct literal sets outcome: Some(...)", () => {
    it("struct literal counts match outcome: Some(...) counts; outcome: None is absent", () => {
      // Count lines that contain `TypeName {` but are NOT struct type definitions
      // (`pub struct TypeName {`) and NOT function-return-type annotations (`-> TypeName {`).
      // Both exclusions are needed: type defs and return-type `{` are on lines that contain
      // "struct " or "->" before the type name.
      const countLiterals = (typeName: string) =>
        prodCode.split("\n").filter((line) => {
          const idx = line.indexOf(`${typeName} {`);
          if (idx === -1) return false;
          const before = line.slice(0, idx);
          return !before.includes("struct ") && !before.includes("->");
        }).length;

      const pushLiterals = countLiterals("MotionPushDto");
      const pullLiterals = countLiterals("MotionPullDto");
      const listingLiterals = countLiterals("MotionFileListingDto");
      const outcomeSome = (prodCode.match(/\boutcome:\s*Some\(/g) ?? []).length;

      expect(pushLiterals, "expected MotionPushDto struct literals in production code").toBeGreaterThan(0);
      expect(pullLiterals, "expected MotionPullDto struct literals in production code").toBeGreaterThan(0);
      expect(listingLiterals, "expected MotionFileListingDto struct literals in production code").toBeGreaterThan(0);

      // Every struct literal must supply `outcome: Some(...)`.
      expect(outcomeSome, "count of outcome: Some(...) must equal total struct literals").toBe(
        pushLiterals + pullLiterals + listingLiterals
      );

      // Belt-and-suspenders: outcome: None must never appear.
      expect(prodCode, "outcome: None must not appear in production code").not.toContain("outcome: None");
    });
  });

  describe("(4) push give-up wording guards", () => {
    it("pushUnconfirmed: says storage is unconfirmed, not flatly 'not stored', not 'was saved'", () => {
      const koText = ko["DeviceDetail_Motion_pushUnconfirmed"];
      const enText = en["DeviceDetail_Motion_pushUnconfirmed"];

      expect(koText, "DeviceDetail_Motion_pushUnconfirmed missing from ko.json").toBeDefined();
      expect(enText, "DeviceDetail_Motion_pushUnconfirmed missing from en.json").toBeDefined();

      // Must express that storage could not be confirmed.
      expect(koText, "ko pushUnconfirmed must say storage could not be confirmed").toMatch(
        /확인하지 못했습니다|확인 불가|확인되지 않/
      );
      expect(enText, "en pushUnconfirmed must say storage could not be confirmed").toMatch(
        /could not be confirmed|may or may not/i
      );

      // Must NOT flatly say "was not stored" (the file may or may not have been stored).
      expect(koText, "ko pushUnconfirmed must not flatly say 저장되지 않았습니다").not.toContain(
        "저장되지 않았습니다"
      );
      expect(enText, "en pushUnconfirmed must not flatly say 'not stored'").not.toMatch(/\bnot stored\b/i);

      // Must NOT claim the file was definitely saved.
      expect(koText, "ko pushUnconfirmed must not claim the file was saved").not.toMatch(
        /저장되었습니다|저장됐습니다/
      );
      expect(enText, "en pushUnconfirmed must not claim the file was saved").not.toMatch(
        /\bwas\s+stored\b|\bwas\s+saved\b/i
      );
    });

    it("pushNotStored: never claims the file was saved", () => {
      const koText = ko["DeviceDetail_Motion_pushNotStored"];
      const enText = en["DeviceDetail_Motion_pushNotStored"];

      expect(koText, "DeviceDetail_Motion_pushNotStored missing from ko.json").toBeDefined();
      expect(enText, "DeviceDetail_Motion_pushNotStored missing from en.json").toBeDefined();

      expect(koText, "ko pushNotStored must not claim the file was saved").not.toMatch(/저장되었습니다|저장됐습니다/);
      expect(enText, "en pushNotStored must not claim the file was saved").not.toMatch(
        /\bwas\s+stored\b|\bwas\s+saved\b/i
      );
    });
  });
});
