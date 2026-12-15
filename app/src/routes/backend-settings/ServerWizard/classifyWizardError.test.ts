import { afterEach, describe, expect, it, vi } from "vitest";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import { CONNECTION_TEST_CODES } from "../connectionTestFormat";
import { classifyIpcError, errorKeyForTestCode, isOffline, judgeKeyReport, judgeServerReport } from "./classifyWizardError";
import koJson from "@/i18n/ko.json";
import enJson from "@/i18n/en.json";

function report(steps: Partial<BackendConnectionTestStepDto>[], overall: BackendConnectionTestReportDto["overall"] = "Pass"): BackendConnectionTestReportDto {
  return {
    startedAtMs: 0,
    totalMs: 50,
    overall,
    targetUrl: "https://a.example",
    scheme: "https",
    host: "a.example",
    port: 443,
    probePath: "/",
    apiKeyPresent: true,
    bearerPresent: false,
    steps: steps.map((step) => ({ id: "Config", status: "Pass", elapsedMs: 1, code: null, detail: null, ...step })),
  };
}

const reachable = [
  { id: "Config" as const },
  { id: "Dns" as const },
  { id: "Tcp" as const },
  { id: "Tls" as const },
  { id: "Http" as const, elapsedMs: 42 },
];

describe("classifyWizardError", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps every connection-test code to a catalog key with ko/en text", () => {
    const ko = koJson as Record<string, string>;
    const en = enJson as Record<string, string>;
    for (const code of CONNECTION_TEST_CODES) {
      const key = errorKeyForTestCode(code);
      expect(ko[`RegWizard_Err_${key}_Title`], code).toBeTruthy();
      expect(en[`RegWizard_Err_${key}_Solution`], code).toBeTruthy();
    }
    expect(errorKeyForTestCode("AuthRejected")).toBe("Unauthorized");
    expect(errorKeyForTestCode("AuthForbidden")).toBe("Forbidden");
    expect(errorKeyForTestCode("DnsFailed")).toBe("Network");
    expect(errorKeyForTestCode("HttpTimeout")).toBe("Timeout");
    expect(errorKeyForTestCode("TlsFailed")).toBe("Tls");
    expect(errorKeyForTestCode("InvalidUrl")).toBe("BadUrl");
    expect(errorKeyForTestCode("ServerError")).toBe("Server");
  });

  it.each([
    ['{"errorCode":"UNAUTHORIZED"}', "Unauthorized"],
    ["<html><title>403 Forbidden</title></html>", "Forbidden"],
    ["<html><title>409 Conflict</title></html>", "Conflict"],
    ['{"errorCode":"DUPLICATE"}', "Conflict"],
    ["operation timed out", "Timeout"],
    // acc-backend `ReqwestTransport` on a stalled server (leak audit M3).
    ["Backend request timed out: error sending request for url (http://127.0.0.1:8080/v1/service/stores?country_code=KR)", "Timeout"],
    ["connection refused", "Network"],
    ["400 Bad Request", "BadRequest"],
    ['{"errorCode":"VALIDATION_ERROR"}', "BadRequest"],
    ["503 Service Unavailable", "Server"],
    ["404 Not Found", "NotFound"],
    ["something else", "Unknown"],
    // acc-backend `into_data_with_status`: a rejected create keeps its HTTP status in front.
    ['HTTP 400: {"message":"object_name is invalid"}', "BadRequest"],
    ["HTTP 422: Unprocessable Entity", "BadRequest"],
    ['HTTP 409: {"message":"object already exists"}', "Conflict"],
    ['HTTP 400: {"board_id":"409"}', "BadRequest"],
  ])("classifies the IPC error %j as %s", (raw, key) => {
    expect(classifyIpcError(raw)).toEqual({ key, raw });
    expect(classifyIpcError(new Error(raw)).key).toBe(key);
  });

  it("reads navigator.onLine for Offline", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    expect(isOffline()).toBe(true);
  });
});

describe("judgeServerReport / judgeKeyReport", () => {
  it("passes when Config…Http pass, ignoring Auth and later", () => {
    expect(judgeServerReport(report([...reachable, { id: "Auth", status: "Fail", code: "AuthRejected" }]))).toEqual({ kind: "ok", ms: 42 });
  });

  it("an http:// target passes with an Insecure warning (Tls skipped as NotApplicable)", () => {
    const verdict = judgeServerReport(
      report([
        { id: "Config", status: "Warn", code: "InsecureScheme" },
        { id: "Dns" },
        { id: "Tcp" },
        { id: "Tls", status: "Skip", code: "NotApplicable" },
        { id: "Http" },
      ]),
    );
    expect(verdict.kind).toBe("warn");
    expect(verdict.kind === "warn" && verdict.error.key).toBe("Insecure");
  });

  it("names the first failing step, not the Tls skip it caused", () => {
    const verdict = judgeServerReport(
      report([{ id: "Config" }, { id: "Dns" }, { id: "Tcp" }, { id: "Tls", status: "Skip", code: "TlsUndetermined" }, { id: "Http", status: "Fail", code: "HttpTimeout" }], "Fail"),
    );
    expect(verdict).toEqual({ kind: "error", error: { key: "Timeout", raw: null } });
    expect(judgeServerReport(report([{ id: "Config" }, { id: "Dns", status: "Fail", code: "DnsFailed", detail: "no such host" }], "Fail"))).toEqual({
      kind: "error",
      error: { key: "Network", raw: "no such host" },
    });
  });

  it("the key screen needs Auth to pass", () => {
    expect(judgeKeyReport(report([...reachable, { id: "Auth" }])).kind).toBe("ok");
    expect(judgeKeyReport(report([...reachable, { id: "Auth", status: "Fail", code: "AuthRejected" }], "Fail"))).toEqual({
      kind: "error",
      error: { key: "Unauthorized", raw: null },
    });
    expect(judgeKeyReport(report([...reachable, { id: "Auth", status: "Fail", code: "AuthForbidden" }], "Fail"))).toMatchObject({
      error: { key: "Forbidden" },
    });
  });
});
