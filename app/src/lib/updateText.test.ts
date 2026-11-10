import { describe, expect, it } from "vitest";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import {
  BUSY_LABEL_KEY,
  formatUpdateError,
  NOT_CONFIGURED_LABEL_KEY,
  SAFE_MODE_LABEL_KEY,
  STAGE_LABEL_KEY,
} from "./updateText";

const LABEL_KEYS = [
  ...Object.values(STAGE_LABEL_KEY),
  ...Object.values(NOT_CONFIGURED_LABEL_KEY),
  ...Object.values(SAFE_MODE_LABEL_KEY),
  ...Object.values(BUSY_LABEL_KEY),
];

describe("updateText", () => {
  it("covers all nine error stages, three not-configured reasons, three safe-mode reasons and two busy reasons", () => {
    expect(Object.keys(STAGE_LABEL_KEY)).toHaveLength(9);
    expect(Object.keys(NOT_CONFIGURED_LABEL_KEY)).toHaveLength(3);
    expect(Object.keys(SAFE_MODE_LABEL_KEY)).toHaveLength(3);
    expect(Object.keys(BUSY_LABEL_KEY)).toHaveLength(2);
  });

  it.each(LABEL_KEYS)("%s has a non-empty Korean and English label", (key) => {
    expect((koJson as Record<string, string>)[key]).toBeTruthy();
    expect((enJson as Record<string, string>)[key]).toBeTruthy();
  });

  it("formats an error as '<stage label> — <detail>'", () => {
    const labels: Record<string, string> = { Update_Stage_Tls: "보안 연결(TLS)" };

    expect(
      formatUpdateError((key) => labels[key], {
        endpoint: "https://updates.example.com/acc/stable/latest.json",
        stage: "tls",
        detail: "certificate expired",
        elapsedMs: 123,
      }),
    ).toBe("보안 연결(TLS) — certificate expired");
  });
});
