import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ManualLanguage } from "@/i18n";
import { getTopic } from "./loader";
import { renderTopic } from "./render";
import {
  ALL_TROUBLESHOOTING_LINKS,
  MOTION_LINKS,
  TROUBLESHOOTING_UNKNOWN,
  troubleshootingForBackendError,
  troubleshootingForConnectError,
  troubleshootingForConnectionTest,
  troubleshootingForConnectionTestReport,
  troubleshootingForFileMessage,
  troubleshootingForMotion,
  troubleshootingForPowerMessage,
  troubleshootingForUpdate,
} from "./troubleshootingLinks";

function headingIds(lang: ManualLanguage): Set<string> {
  const topic = getTopic(lang, "troubleshooting");
  if (!topic) throw new Error(`no troubleshooting topic in ${lang}`);
  return new Set(renderTopic(topic.body, lang, topic.title).headings.map((heading) => heading.id));
}

describe("troubleshootingLinks", () => {
  it.each(["ko", "en", "zh"] as const)("every anchor in every map is a heading of the %s troubleshooting topic", (lang) => {
    const ids = headingIds(lang);
    const missing = [...new Set(ALL_TROUBLESHOOTING_LINKS.map((target) => target.anchor))].filter(
      (anchor) => !ids.has(anchor),
    );
    expect(missing).toEqual([]);
    expect(ALL_TROUBLESHOOTING_LINKS.every((target) => target.topicId === "troubleshooting")).toBe(true);
  });

  it("covers every failure outcome motionResultText.ts localizes", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.join(here, "../routes/device-detail/MotionTab/motionResultText.ts"), "utf8");
    const success = new Set(["pushStoredMatched", "pushStoredVerified", "pullOk", "listingOk", "listingEmpty"]);
    const failures = [...source.matchAll(/case "([a-zA-Z]+)":/g)].map((m) => m[1]).filter((code) => !success.has(code));
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.filter((code) => !(code in MOTION_LINKS))).toEqual([]);
  });

  it("sends a connection-test step to its own item unless the code says otherwise", () => {
    expect(troubleshootingForConnectionTest("Dns", "DnsFailed").anchor).toBe("서버-dns");
    expect(troubleshootingForConnectionTest("Endpoint", "StoreNotFound").anchor).toBe("서버-스토어");
    expect(troubleshootingForConnectionTest("Endpoint", "AuthRejected").anchor).toBe("서버-인증");
    expect(troubleshootingForConnectionTest("Tcp", "Timeout").anchor).toBe("서버-테스트-중단");
    expect(troubleshootingForConnectionTest("Sync").anchor).toBe("서버-동기화");
  });

  it("maps backend errors by key first, then kind, and connect errors by operation", () => {
    expect(troubleshootingForBackendError({ key: "BackendError_ApiKeyStore", kind: "storage" }).anchor).toBe(
      "일반-api-키-저장소",
    );
    expect(troubleshootingForBackendError({ key: "BackendError_SaveFailed", kind: "storage" }).anchor).toBe(
      "일반-저장-실패",
    );
    expect(troubleshootingForBackendError({ key: "BackendError_Unknown", kind: "unknown" })).toEqual(
      TROUBLESHOOTING_UNKNOWN,
    );
    expect(
      troubleshootingForConnectError({ key: "BackendError_PortBusy", kind: "portBusy", operation: "connect" }).anchor,
    ).toBe("시리얼-포트-사용-중");
    expect(
      troubleshootingForConnectError({ key: "BackendError_Timeout", kind: "timeout", operation: "connect" }).anchor,
    ).toBe("시리얼-포트-열기-실패");
    expect(
      troubleshootingForConnectError({ key: "BackendError_Unknown", kind: "unknown", operation: "disconnect" }).anchor,
    ).toBe("시리얼-연결-끊김");
  });

  it("sends a Fail/Warn run's overall line to the first Fail step, else the first Warn, else 'test stopped'", () => {
    const steps = [
      { id: "Latency", status: "Warn", code: "SlowLatency" },
      { id: "Auth", status: "Fail", code: "AuthRejected" },
    ] as const;
    expect(troubleshootingForConnectionTestReport(steps).anchor).toBe("서버-인증");
    expect(troubleshootingForConnectionTestReport(steps.slice(0, 1)).anchor).toBe("서버-지연");
    expect(troubleshootingForConnectionTestReport([]).anchor).toBe("서버-테스트-중단");
  });

  it("resolves motion outcomes and store error keys, falling back to the direction's item", () => {
    expect(troubleshootingForMotion("pushUnconfirmed", "pushError").anchor).toBe("모션-저장-미확인");
    expect(troubleshootingForMotion("DeviceDetail_MotionInvalidName", "pushError").anchor).toBe("모션-전송-거부");
    expect(troubleshootingForMotion("DeviceDetail_Motion_pullError", "pullError").anchor).toBe("모션-전송-오류");
    expect(troubleshootingForMotion("somethingNew", "listingError").anchor).toBe("모션-목록-실패");
    expect(troubleshootingForMotion(null, "pullError").anchor).toBe("모션-전송-오류");
  });

  it("links only the failing Files-tab and power messages", () => {
    expect(troubleshootingForFileMessage("DeviceDetail_Files_SaveRefusedNotIntact")?.anchor).toBe("파일-저장-실패");
    expect(troubleshootingForFileMessage("DeviceDetail_Files_VerifyMismatch")?.anchor).toBe("파일-검증-실패");
    expect(troubleshootingForFileMessage("DeviceDetail_Files_Saved")).toBeNull();
    expect(troubleshootingForFileMessage(undefined)).toBeNull();
    expect(troubleshootingForPowerMessage("DeviceDetail_Power_Refused")?.anchor).toBe("전원-잠금-거부");
    expect(troubleshootingForPowerMessage("DeviceDetail_Power_Unlocked")).toBeNull();
  });

  it("falls back to the update group without a stage", () => {
    expect(troubleshootingForUpdate("signature").anchor).toBe("업데이트-서명");
    expect(troubleshootingForUpdate(null).anchor).toBe("업데이트-오류");
  });
});
