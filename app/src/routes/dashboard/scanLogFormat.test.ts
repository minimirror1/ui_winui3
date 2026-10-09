import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { ScanLogEntry } from "@/stores/deviceStore";
import { formatScanLogLine, formatScanLogText } from "./scanLogFormat";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);

function entry(overrides: Partial<ScanLogEntry>): ScanLogEntry {
  return {
    at: Date.now(),
    id: null,
    phase: "started",
    message: "",
    elapsedMs: 0,
    ...overrides,
  };
}

describe("formatScanLogLine", () => {
  it("prefixes every line with an HH:mm:ss timestamp", () => {
    const line = formatScanLogLine(entry({ phase: "probing", id: 1 }), t);
    expect(line).toMatch(/^\d{2}:\d{2}:\d{2} /);
  });

  it("formats a started line with the scan range", () => {
    const line = formatScanLogLine(entry({ phase: "started", message: "1-10" }), t);
    expect(line).toContain("검색 시작: ID 1–10");
  });

  it("formats a probing line with the id", () => {
    const line = formatScanLogLine(entry({ phase: "probing", id: 3 }), t);
    expect(line).toContain("ID 3 조회 중…");
  });

  it("formats a found line with the device name and elapsed time", () => {
    const line = formatScanLogLine(
      entry({ phase: "found", id: 3, message: "Device 3", elapsedMs: 42 }),
      t,
    );
    expect(line).toContain("ID 3 발견 — Device 3 (42 ms)");
  });

  it("formats a timeout line with the elapsed time", () => {
    const line = formatScanLogLine(entry({ phase: "timeout", id: 4, elapsedMs: 500 }), t);
    expect(line).toContain("ID 4 응답 없음 (500 ms)");
  });

  it("formats an error line with the message", () => {
    const line = formatScanLogLine(entry({ phase: "error", id: 5, message: "serial timeout" }), t);
    expect(line).toContain("ID 5 오류 — serial timeout");
  });

  it("formats a completed line with the found count and total elapsed time", () => {
    const line = formatScanLogLine(entry({ phase: "completed", message: "2", elapsedMs: 1200 }), t);
    expect(line).toContain("검색 완료: 2대 발견 (1200 ms)");
  });

  it("formats a failed line with the error message", () => {
    const line = formatScanLogLine(entry({ phase: "failed", message: "Not connected" }), t);
    expect(line).toContain("검색 실패: Not connected");
  });

  it("formats a retryFound line with the id and attempt number", () => {
    const line = formatScanLogLine(entry({ phase: "retryFound", id: 7, message: "2" }), t);
    expect(line).toContain("ID 7 재시도 2회차에서 발견");
  });

  it("formats a retryMissed line with the id and attempt number", () => {
    const line = formatScanLogLine(entry({ phase: "retryMissed", id: 7, message: "1" }), t);
    expect(line).toContain("ID 7 재시도 1회차 응답 없음");
  });
});

describe("formatScanLogText", () => {
  it("joins the rendered lines with \\n", () => {
    const text = formatScanLogText(
      [
        entry({ phase: "probing", id: 1 }),
        entry({ phase: "timeout", id: 1, elapsedMs: 300 }),
      ],
      t,
    );
    const lines = text.split("\n");

    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("ID 1 조회 중…");
    expect(lines[1]).toContain("ID 1 응답 없음 (300 ms)");
  });

  it("returns an empty string for an empty log", () => {
    expect(formatScanLogText([], t)).toBe("");
  });
});
