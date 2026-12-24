import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import en from "@/i18n/en.json";
import ko from "@/i18n/ko.json";
import zh from "@/i18n/zh.json";
import { complianceCsv, complianceJson } from "./complianceReport";
import { complianceReport } from "./fixtures";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// compliance/ → device-detail/ → routes/ → src/ → app/
const TAURI = path.resolve(HERE, "../../../../src-tauri");

const LANGUAGES: Record<string, Record<string, string>> = { ko, en, zh };

/** The quoted words of a Rust list or enum. */
function rustSource(file: string): string {
  return readFileSync(path.join(TAURI, file), "utf8");
}

function snake(name: string): string {
  return name.replace(/(?!^)([A-Z])/g, "_$1").toLowerCase();
}

function variants(source: string, enumName: string): string[] {
  const body = new RegExp(`pub enum ${enumName} \\{([\\s\\S]*?)\\n\\}`).exec(source)![1];
  return [...body.matchAll(/^\s*([A-Z]\w*),/gm)].map((match) => snake(match[1]));
}

describe("compliance words", () => {
  const judge = rustSource("crates/acc-protocol/src/compliance/judge.rs");
  const runner = rustSource("src/commands/compliance.rs");
  const noteList = /pub const NOTE_CODES: &\[&str\] = &\[([\s\S]*?)\];/.exec(judge)![1];
  const keys = [
    ...[...noteList.matchAll(/"(\w+)"/g)].map((match) => `Compliance_Note_${match[1]}`),
    ...variants(runner, "ComplianceVerdictDto").map((code) => `Compliance_Verdict_${code}`),
    ...variants(runner, "ComplianceConfidenceDto").map((code) => `Compliance_Confidence_${code}`),
    ...variants(runner, "ComplianceTargetDto").map((code) => `Compliance_Target_${code}`),
  ];

  it("has a sentence in every language for every code the backend can send", () => {
    expect(keys.length).toBeGreaterThan(100);
    for (const [language, words] of Object.entries(LANGUAGES)) {
      expect(keys.filter((key) => !words[key]), language).toEqual([]);
    }
  });

  it("uses the same placeholders in every language", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\{\w+\}\}/g)].map((m) => m[0]).sort();
    for (const key of Object.keys(ko).filter((key) => key.startsWith("Compliance_"))) {
      for (const [language, words] of Object.entries(LANGUAGES)) {
        expect(placeholders(words[key]), `${language} ${key}`).toEqual(placeholders(LANGUAGES.ko[key]));
      }
    }
  });

  it("speaks 합니다체 in Korean", () => {
    const haeyo = Object.entries(ko as Record<string, string>)
      .filter(([key]) => key.startsWith("Compliance_"))
      .filter(([, text]) => /(요|죠)(?=$|[\s.!?,)」])/.test(text.replace(/필요|중요|주요|개요|수요/g, "")));
    expect(haeyo).toEqual([]);
  });
});

describe("complianceCsv", () => {
  const t = i18n.getFixedT("ko");

  it("starts with a BOM, keeps stable columns and names the virtual device on every line", () => {
    const csv = complianceCsv(complianceReport(), t);
    expect(csv.startsWith("\uFEFFtested_at,device_id,target,target_text,")).toBe(true);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    for (const line of lines.slice(1)) {
      expect(line).toContain('"virtual_fixture","가상 장치(ACC 내장)"');
    }
    expect(lines[2]).toContain('"0x10","GetMotors","mock_suspected","모의(Mock) 의심","high","높음","1"');
    expect(lines[2]).toContain("모터 3개.");
  });

  it("doubles quotes inside a field", () => {
    const report = complianceReport();
    report.rows[0].notes = [{ code: "port_error", params: { error: 'no "port"' } }];
    expect(complianceCsv(report, t)).toContain('"포트 오류: no ""port"""');
  });
});

describe("complianceJson", () => {
  it("carries the whole report with the target spelled out", () => {
    const report = complianceReport();
    const parsed = JSON.parse(complianceJson(report, i18n.getFixedT("en")));
    expect(parsed.targetText).toBe("Virtual device (built into ACC)");
    expect(parsed.testedAt).toBe(new Date(report.startedAtMs).toISOString());
    expect(parsed.rows).toEqual(report.rows);
    expect(parsed.writeRestore).toBe(false);
  });
});
