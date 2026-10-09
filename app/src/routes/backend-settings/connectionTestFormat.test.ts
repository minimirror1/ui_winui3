import { describe, expect, it } from "vitest";
import i18n from "@/i18n/index";
import enJson from "@/i18n/en.json";
import koJson from "@/i18n/ko.json";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import {
  CONNECTION_TEST_CODES,
  CONNECTION_TEST_STEP_ORDER,
  codeCauseKey,
  formatConnectionTestLog,
  missingMappingsCountFromDetail,
  normalizeTxtSavePath,
  skewSecondsFromDetail,
} from "./connectionTestFormat";

describe("CONNECTION_TEST_STEP_ORDER", () => {
  it("has the ten step ids", () => {
    expect(CONNECTION_TEST_STEP_ORDER).toEqual([
      "Config",
      "Dns",
      "Tcp",
      "Tls",
      "Http",
      "Latency",
      "Auth",
      "Endpoint",
      "Clock",
      "Sync",
    ]);
  });
});

describe("CONNECTION_TEST_CODES i18n parity", () => {
  it("has a BackendTest_Code_<code> cause key in both ko.json and en.json for every code", () => {
    for (const code of CONNECTION_TEST_CODES) {
      const key = codeCauseKey(code);
      expect(Object.hasOwn(koJson, key), key).toBe(true);
      expect(Object.hasOwn(enJson, key), key).toBe(true);
    }
  });
});

describe("skewSecondsFromDetail", () => {
  it("parses the signed seconds out of a clock-skew detail string", () => {
    expect(skewSecondsFromDetail("skew -42 s")).toBe(-42);
    expect(skewSecondsFromDetail("skew +1 s")).toBe(1);
    expect(skewSecondsFromDetail(null)).toBeNull();
    expect(skewSecondsFromDetail("not a skew string")).toBeNull();
  });
});

describe("missingMappingsCountFromDetail", () => {
  it("[EXTRA] parses the missing count out of a MappingObjectsMissing detail string", () => {
    expect(missingMappingsCountFromDetail("1 of 2 mapped objects not in store")).toBe(1);
    expect(missingMappingsCountFromDetail("2 of 4 mapped objects not in store")).toBe(2);
    expect(missingMappingsCountFromDetail(null)).toBeNull();
    expect(missingMappingsCountFromDetail("skew +1 s")).toBeNull();
  });
});

describe("normalizeTxtSavePath", () => {
  it("collapses a GTK-duplicated trailing .txt.txt to a single .txt, case-insensitively", () => {
    expect(normalizeTxtSavePath("/tmp/server-connection-test.txt.txt")).toBe(
      "/tmp/server-connection-test.txt",
    );
    expect(normalizeTxtSavePath("/tmp/server-connection-test.TXT.txt")).toBe(
      "/tmp/server-connection-test.TXT",
    );
  });

  it("appends .txt only when the path has no .txt extension at all", () => {
    expect(normalizeTxtSavePath("/tmp/server-connection-test")).toBe(
      "/tmp/server-connection-test.txt",
    );
    expect(normalizeTxtSavePath("/tmp/server-connection-test.log")).toBe(
      "/tmp/server-connection-test.log.txt",
    );
  });

  it("leaves a path that already ends in a single .txt unchanged", () => {
    expect(normalizeTxtSavePath("/tmp/server-connection-test.txt")).toBe(
      "/tmp/server-connection-test.txt",
    );
    expect(normalizeTxtSavePath("/tmp/server-connection-test.TXT")).toBe(
      "/tmp/server-connection-test.TXT",
    );
  });
});

describe("formatConnectionTestLog", () => {
  it("renders the docs/server-connection-test-plan.md §5.4 example", () => {
    const t = i18n.getFixedT("ko");

    function step(
      id: BackendConnectionTestStepDto["id"],
      fields: Partial<BackendConnectionTestStepDto>,
    ): BackendConnectionTestStepDto {
      return { id, status: "Pass", elapsedMs: null, code: null, detail: null, ...fields };
    }

    const report: BackendConnectionTestReportDto = {
      startedAtMs: new Date(2026, 9, 9, 14, 3, 21).getTime(),
      totalMs: 214,
      overall: "Fail",
      targetUrl: "https://robot-monitor-api.innergm.com",
      scheme: "https",
      host: "robot-monitor-api.innergm.com",
      port: 443,
      probePath: "/v1/service/stores",
      apiKeyPresent: true,
      bearerPresent: false,
      steps: [
        step("Config", { elapsedMs: 0, detail: "https robot-monitor-api.innergm.com:443" }),
        step("Dns", { elapsedMs: 12, detail: "203.0.113.4, 203.0.113.5" }),
        step("Tcp", { elapsedMs: 31, detail: "203.0.113.4:443 (31 ms)" }),
        step("Tls", { elapsedMs: 85 }),
        step("Http", { elapsedMs: 85, detail: "HTTP 401 (85 ms)" }),
        step("Latency", { elapsedMs: 85, detail: "tcp 31 ms · http 85 ms" }),
        step("Auth", { status: "Fail", elapsedMs: 85, code: "AuthRejected", detail: "HTTP 401" }),
        step("Endpoint", { status: "Skip", code: "Skipped" }),
        step("Clock", { detail: "skew +1 s" }),
        step("Sync", { status: "Skip", code: "NoApiKey" }),
      ],
    };

    const expected = [
      "서버 연결 테스트 로그 — 2026-10-09 14:03:21",
      "대상: https://robot-monitor-api.innergm.com (https robot-monitor-api.innergm.com:443)",
      "X-API-Key: 설정됨 (마스킹) · Bearer: 없음",
      "[통과] URL 확인 — 0 ms — https robot-monitor-api.innergm.com:443",
      "[통과] DNS 조회 — 12 ms — 203.0.113.4, 203.0.113.5",
      "[통과] TCP 연결 — 31 ms — 203.0.113.4:443 (31 ms)",
      "[통과] TLS 핸드셰이크 — 85 ms",
      "[통과] HTTP 응답 — 85 ms — HTTP 401 (85 ms)",
      "[통과] 응답 지연 — 85 ms — tcp 31 ms · http 85 ms",
      "[실패] API 키 인증 — 85 ms — HTTP 401",
      "       원인: API 키가 거부되었습니다 (HTTP 401)",
      "       조치: X-API-Key를 다시 설정하세요. 키가 만료되었거나 다른 서버의 키일 수 있습니다",
      "[건너뜀] 스토어 조회 — 이전 단계가 실패해 건너뜀",
      "[통과] 서버 시각 차이 — skew +1 s",
      "[건너뜀] 동기화 상태 — API 키가 설정되어 있지 않습니다",
      "결과: 서버 연결 실패 (214 ms)",
    ].join("\n");

    expect(formatConnectionTestLog(report, t)).toBe(expected);
  });

  it("adds no 조치 line for Skipped, which has no hint key", () => {
    const t = i18n.getFixedT("ko");
    const report: BackendConnectionTestReportDto = {
      startedAtMs: 0,
      totalMs: 10,
      overall: "Fail",
      targetUrl: "https://example.test",
      scheme: "https",
      host: "example.test",
      port: 443,
      probePath: "/v1/service/stores",
      apiKeyPresent: true,
      bearerPresent: false,
      steps: [
        {
          id: "Endpoint",
          status: "Skip",
          elapsedMs: null,
          code: "Skipped",
          detail: null,
        },
      ],
    };

    const log = formatConnectionTestLog(report, t);
    expect(log).not.toContain("조치");
    expect(log).not.toContain("원인");
  });
});
