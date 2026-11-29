import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { backendErrorMessage, describeBackendError, type BackendErrorKind } from "./backendErrors";
import { localizeRawErrorMessage } from "./invoke";

type Case = [raw: string, key: string, kind: BackendErrorKind, params?: Record<string, string | number>];

// Raw strings as the Rust side words them (sources named in backendErrors.ts).
const CASES: Case[] = [
  ["Connection test already running.", "BackendTest_AlreadyRunning", "busy"],
  ["Operating hours must cover all seven days.", "OperatingHours_Error_IncompleteWeek", "invalidInput"],
  [
    "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: MON",
    "BackendError_InvalidHoursDays",
    "invalidInput",
    { days: "MON" },
  ],
  ["Not connected to a serial port", "BackendError_NotConnected", "notConnected"],
  ["failed to open serial port COM3: Access is denied.", "BackendError_PortAccessDenied", "accessDenied", { port: "COM3" }],
  [
    "failed to open serial port /dev/ttyUSB0: Permission denied (os error 13)",
    "BackendError_PortAccessDenied",
    "accessDenied",
    { port: "/dev/ttyUSB0" },
  ],
  ["failed to open serial port /dev/ttyUSB0: Device or resource busy", "BackendError_PortBusy", "portBusy", { port: "/dev/ttyUSB0" }],
  [
    "failed to open serial port COM7: The system cannot find the file specified.",
    "BackendError_PortNotFound",
    "portNotFound",
    { port: "COM7" },
  ],
  ["failed to open serial port /dev/ttyACM1: No such file or directory", "BackendError_PortNotFound", "portNotFound", { port: "/dev/ttyACM1" }],
  ["failed to open serial port COM3: Unknown error", "BackendError_PortOpenFailed", "portOpenFailed", { port: "COM3" }],
  ["serial write failed: peer gone", "BackendError_LinkLost", "linkLost"],
  ["serial read failed: The device does not recognize the command.", "BackendError_LinkLost", "linkLost"],
  ["failed to clear serial buffers: clear failed", "BackendError_SerialError", "portOpenFailed"],
  ["No response from device.", "BackendError_NoResponse", "noResponse"],
  ["The device stopped answering after 3 attempts.", "BackendError_NoResponse", "noResponse"],
  ["Checksum mismatch.", "BackendError_Corrupted", "badResponse"],
  ["CRC32 mismatch on commit; device discarded the partial file.", "BackendError_Corrupted", "badResponse"],
  ["Invalid version payload.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Invalid PONG payload.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Invalid operating-hours payload.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Unsupported operating-hours payload version.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Operating-hours payload must contain seven days.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Malformed CMD_FILE_CRC32 response.", "BackendError_BadDeviceResponse", "badResponse"],
  ["An update check or install is running; try again when it has finished.", "BackendError_UpdateBusy", "busy"],
  ["Scan already in progress", "BackendError_AlreadyRunning", "busy"],
  ["Backend store id is not selected.", "BackendError_StoreNotSelected", "notConfigured"],
  ["Backend base URL is invalid.", "BackendError_InvalidServerUrl", "notConfigured"],
  ["Backend request URL is invalid.", "BackendError_InvalidServerUrl", "notConfigured"],
  ["Backend sync disabled.", "BackendError_SyncDisabled", "notConfigured"],
  ["No backend object mapping for device 12.", "BackendError_NoObjectMapping", "notConfigured", { deviceId: 12 }],
  [
    "Backend request timed out: error sending request for url (https://api.example.invalid/v1/x)",
    "BackendError_ServerTimeout",
    "timeout",
  ],
  [
    "error sending request for url (https://api.example.invalid/v1/x): dns error: failed to lookup address information",
    "BackendError_ServerUnreachable",
    "serverUnreachable",
  ],
  ["tcp connect error: Connection refused (os error 111)", "BackendError_ServerUnreachable", "serverUnreachable"],
  ["Backend response body is empty.", "BackendError_ServerBadResponse", "badResponse"],
  ["Backend response body is invalid.", "BackendError_ServerBadResponse", "badResponse"],
  ['{"errorCode":"UNAUTHORIZED","message":"no token"}', "BackendError_ServerUnauthorized", "auth"],
  ["<html><head><title>401 Unauthorized</title></head></html>", "BackendError_ServerUnauthorized", "auth"],
  ["<html><body>403 Forbidden</body></html>", "BackendError_ServerForbidden", "auth"],
  ['{"errorCode":"NOT_FOUND"}', "BackendError_ServerNotFound", "notFound"],
  ["404 Not Found", "BackendError_ServerNotFound", "notFound"],
  ["<html><body>502 Bad Gateway</body></html>", "BackendError_ServerError", "serverError"],
  ["503 Service Unavailable", "BackendError_ServerError", "serverError"],
  ['{"errorCode":"VALIDATION_ERROR"}', "BackendError_ServerRejected", "invalidInput"],
  ["operation timed out", "BackendError_Timeout", "timeout"],
  [
    "invalid args `deviceId` for command `device_ping`: invalid value: integer `300`, expected u8",
    "BackendError_InvalidDeviceId",
    "invalidInput",
  ],
  // acc-protocol `InvalidDeviceId` (q10-c3-5): 255 is broadcast, 0 the host, 300 used to clamp onto 255.
  ["device id must be 1–254 (got 255)", "BackendError_InvalidDeviceId", "invalidInput"],
  ["device id must be 1–254 (got 0)", "BackendError_InvalidDeviceId", "invalidInput"],
  ["device id must be 1–254 (got -1)", "BackendError_InvalidDeviceId", "invalidInput"],
  ["invalid args `request` for command `serial_connect`: missing field `port`", "BackendError_InvalidInput", "invalidInput"],
  ["Unknown motion action: dance", "BackendError_InvalidInput", "invalidInput"],
  ["year value 70000 does not fit its wire field.", "BackendError_InvalidInput", "invalidInput"],
  [
    "credential store error for AnimatronicsControlCenter.BackendApi/X-API-Key: Platform secure storage failure",
    "BackendError_ApiKeyStore",
    "storage",
  ],
  ["no persistent API key store is configured on this platform", "BackendError_ApiKeyStore", "storage"],
  ["failed to write C:\\data\\app-settings.json: Access is denied. (os error 5)", "BackendError_SaveFailed", "storage"],
];

describe("describeBackendError — table", () => {
  it.each(CASES)("%s → %s", (raw, key, kind, params) => {
    const description = describeBackendError(raw);
    expect(description).toEqual({ key, kind, detail: raw, ...(params ? { params } : {}) });
    // Every covered key must exist in the Korean table, not fall back to the key itself.
    expect(backendErrorMessage(description)).not.toBe(key);
  });

  it("unknown text → generic message, raw text kept as detail", () => {
    expect(describeBackendError("device not found")).toEqual({
      key: "BackendError_Unknown",
      kind: "unknown",
      detail: "device not found",
    });
    expect(localizeRawErrorMessage("device not found")).toBe(
      "작업을 완료하지 못했어요. 잠시 후 다시 시도해 보세요.",
    );
  });

  it("passes backend text that is already Korean through unchanged", () => {
    const raw = "안전 모드에서는 시리얼 포트에 연결하지 않습니다.";
    expect(describeBackendError(raw).kind).toBe("unknown");
    expect(localizeRawErrorMessage(raw)).toBe(raw);
  });

  it("does not read a stray status-like number in plain text as an HTTP error", () => {
    expect(describeBackendError("failed to open serial port COM404: Unknown error").kind).toBe("portOpenFailed");
    expect(describeBackendError("motors unavailable 500").kind).toBe("unknown");
  });
});

describe("describeBackendError — Korean / English text", () => {
  afterEach(async () => {
    await i18n.changeLanguage("ko");
  });

  it("renders friendly 해요체 Korean with the port name filled in", () => {
    expect(localizeRawErrorMessage("Not connected to a serial port")).toBe(
      "장치와 연결돼 있지 않아요. 연결 화면에서 포트를 골라 먼저 연결해 주세요.",
    );
    expect(localizeRawErrorMessage("failed to open serial port COM3: Access is denied.")).toBe(
      "COM3 포트를 열 수 없어요. 다른 프로그램이 이 포트를 쓰고 있지 않은지 확인하고 다시 연결해 보세요.",
    );
    expect(localizeRawErrorMessage("serial read failed: gone")).toBe(
      "장치와의 연결이 끊겼어요. USB 수신기가 연결돼 있는지 확인하고 다시 연결해 보세요.",
    );
    expect(localizeRawErrorMessage("Backend store id is not selected.")).toBe(
      "매장이 선택되지 않았어요. 매장·서버 설정에서 매장을 고르고 저장해 주세요.",
    );
    expect(localizeRawErrorMessage("device id must be 1–254 (got 255)")).toBe(
      "장치 번호가 올바르지 않아요. 1~254 사이의 번호인지 확인해 주세요.",
    );
  });

  it("keeps the invalid-hours special case, naming the days in the UI language", async () => {
    const raw =
      "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: TUE, SAT";
    expect(localizeRawErrorMessage(raw)).toBe(
      "화, 토: 여는 시간이 닫는 시간보다 빨라야 하고, 두 시간 모두 00:00~23:59 사이여야 합니다. 자정을 넘기는 영업시간은 보낼 수 없습니다.",
    );
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage(raw)).toMatch(/^Tue, Sat: /);
  });

  it("renders English when the UI language is English", async () => {
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage("failed to open serial port /dev/ttyUSB0: Device or resource busy")).toBe(
      "Port /dev/ttyUSB0 is in use by another program. Close that program and connect again.",
    );
    expect(localizeRawErrorMessage("something odd")).toBe("Couldn't finish the task. Please try again in a moment.");
  });
});
