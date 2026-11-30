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
  // acc-protocol firmware.rs `try_ok_payload`
  ["Invalid response header.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Incomplete response payload.", "BackendError_BadDeviceResponse", "badResponse"],
  ["Device returned Busy for SaveFile.", "BackendError_BadDeviceResponse", "badResponse"],
  ["An update check or install is running; try again when it has finished.", "BackendError_UpdateBusy", "busy"],
  ["Scan already in progress", "BackendError_AlreadyRunning", "busy"],
  ["Backend store id is not selected.", "BackendError_StoreNotSelected", "notConfigured"],
  ["Backend base URL is invalid.", "BackendError_InvalidServerUrl", "notConfigured"],
  ["Backend request URL is invalid.", "BackendError_InvalidServerUrl", "notConfigured"],
  ["Backend base URL must use https:// (http:// is allowed only for localhost).", "BackendError_InsecureServerUrl", "notConfigured"],
  ["Backend sync disabled.", "BackendError_SyncDisabled", "notConfigured"],
  // acc-backend http.rs `RESPONSE_TOO_LARGE` (t19-c15a)
  [
    "Backend response body exceeds the size limit (8388608 bytes).",
    "BackendError_ServerResponseTooLarge",
    "badResponse",
    { maxMiB: 8 },
  ],
  ["Backend response body exceeds the size limit (1048576 bytes).", "BackendError_ServerResponseTooLarge", "badResponse", { maxMiB: 1 }],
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
  // commands/backend.rs `ReqwestTransport::shared_command` — reqwest's Builder-kind Display.
  ["builder error", "BackendError_ServerUnreachable", "serverUnreachable"],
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
  // acc-protocol error.rs `UnsupportedDayOfWeek` / `ScheduleTooLong` (commands/ops.rs write path)
  ["Unsupported day of week: FUNDAY", "BackendError_InvalidInput", "invalidInput"],
  ["Operating-hours schedule must not exceed seven days.", "BackendError_InvalidInput", "invalidInput"],
  // acc-core country.rs `InvalidCountryCode` (commands/settings.rs `apply_settings_patch`)
  ['"ZZ" is not an ISO 3166-1 alpha-2 country code.', "BackendError_InvalidInput", "invalidInput"],
  [
    "credential store error for AnimatronicsControlCenter.BackendApi/X-API-Key: Platform secure storage failure",
    "BackendError_ApiKeyStore",
    "storage",
  ],
  ["no persistent API key store is configured on this platform", "BackendError_ApiKeyStore", "storage"],
  ["failed to write C:\\data\\app-settings.json: Access is denied. (os error 5)", "BackendError_SaveFailed", "storage"],
  // Bare OS errors: diagnostics.rs `traffic_export_log` ("{path}: {err}"), settings.rs
  // `settings_open_folder` (`create_dir_all`, opener `open_path`) — English or Korean Windows.
  ["C:\\Users\\op\\traffic.log: Access is denied. (os error 5)", "BackendError_FileSystem", "storage"],
  ["C:\\Users\\op\\traffic.log: 액세스가 거부되었습니다. (os error 5)", "BackendError_FileSystem", "storage"],
  ["Access is denied. (os error 5)", "BackendError_FileSystem", "storage"],
  ["지정된 파일을 찾을 수 없습니다. (os error 2)", "BackendError_FileSystem", "storage"],
  ["액세스가 거부되었습니다. (0x80070005)", "BackendError_FileSystem", "storage"],
  // `MessageCode::error` bodies — exact strings pinned by acc-core `ui_message_prefixes_each_error_with_its_message_code`
  // and the app crate's serial.rs / settings.rs.
  [
    "[savedDevices.readFailed] The saved device list file could not be read: denied",
    "MessageCode_savedDevices.readFailed",
    "storage",
  ],
  [
    "[savedDevices.corrupt] The saved device list file is corrupt: expected value at line 1 column 1",
    "MessageCode_savedDevices.corrupt",
    "storage",
  ],
  [
    "[savedDevices.newerVersion] The saved device list file version 3 is newer than this app.",
    "MessageCode_savedDevices.newerVersion",
    "storage",
    { found: 3 },
  ],
  [
    "[savedDevices.invalid] The saved device list is invalid: duplicate device id(s): [4]",
    "MessageCode_savedDevices.invalid",
    "invalidInput",
  ],
  ["[serial.safeMode] Safe mode does not open serial ports.", "MessageCode_serial.safeMode", "notConfigured"],
  [
    "[settings.folderUnknown] The settings file's parent folder could not be determined.",
    "MessageCode_settings.folderUnknown",
    "storage",
  ],
  // The code wins over text rules, even when the quoted OS error would match one (timeout / Korean).
  [
    "[savedDevices.readFailed] The saved device list file could not be read: 작업 시간이 초과되었습니다. timed out (os error 1460)",
    "MessageCode_savedDevices.readFailed",
    "storage",
  ],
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

  it("passes OS-localized Korean text no rule knows through unchanged", () => {
    // No `(os error N)` tail — with one, the file/folder OS-error rule classifies it (table above).
    const raw = "장치 드라이버가 요청을 처리하지 못했습니다.";
    expect(describeBackendError(raw).kind).toBe("unknown");
    expect(localizeRawErrorMessage(raw)).toBe(raw);
  });

  it("lets a text rule classify Korean OS text it recognises", () => {
    // Formerly the Korean catch-all ran first and hid this.
    expect(describeBackendError("failed to write C:\\a.json: 액세스가 거부되었습니다. (os error 5)").key).toBe(
      "BackendError_SaveFailed",
    );
  });

  it("does not trust an unknown bracketed code — falls through to the text rules", () => {
    expect(describeBackendError("[future.thing] Something new.")).toEqual({
      key: "BackendError_Unknown",
      kind: "unknown",
      detail: "[future.thing] Something new.",
    });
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

  it("renders the T17-1 texts as sentences, the raw text only in detail", async () => {
    const osRaw = "C:\\Users\\op\\traffic.log: 액세스가 거부되었습니다. (os error 5)";
    expect(localizeRawErrorMessage(osRaw)).toBe(
      "파일이나 폴더 작업을 마치지 못했어요. 폴더 권한과 디스크 공간을 확인하고 다시 시도해 보세요.",
    );
    expect(describeBackendError(osRaw).detail).toBe(osRaw);
    expect(localizeRawErrorMessage('"ZZ" is not an ISO 3166-1 alpha-2 country code.')).toBe(
      "입력한 값을 처리할 수 없어요. 값을 확인하고 다시 시도해 주세요.",
    );
    expect(localizeRawErrorMessage("builder error")).toBe("서버에 연결할 수 없어요. 인터넷 연결과 서버 주소를 확인해 주세요.");
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage(osRaw)).toBe(
      "Couldn't finish the file or folder operation. Check folder permissions and disk space, then try again.",
    );
  });

  it("keeps the invalid-hours special case, naming the days in the UI language", async () => {
    const raw =
      "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: TUE, SAT";
    expect(localizeRawErrorMessage(raw)).toBe(
      "화, 토: 여는 시간이 닫는 시간보다 빨라야 하고, 두 시간 모두 00:00~23:59 사이여야 해요. 자정을 넘기는 영업시간은 보낼 수 없어요.",
    );
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage(raw)).toMatch(/^Tue, Sat: /);
  });

  it("renders MessageCode errors with their params in both languages", async () => {
    const raw = "[savedDevices.newerVersion] The saved device list file version 3 is newer than this app.";
    expect(localizeRawErrorMessage(raw)).toBe(
      "저장 장치 목록 파일(버전 3)이 이 앱보다 새 버전에서 만들어졌어요. 앱을 업데이트해 주세요.",
    );
    expect(localizeRawErrorMessage("[serial.safeMode] Safe mode does not open serial ports.")).toBe(
      "안전 모드에서는 시리얼 포트에 연결하지 않아요.",
    );
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage(raw)).toBe(
      "The saved device list file (version 3) was made by a newer version of the app. Update the app.",
    );
    expect(localizeRawErrorMessage("[serial.safeMode] Safe mode does not open serial ports.")).toBe(
      "Serial ports aren't connected in safe mode.",
    );
  });

  it("renders English when the UI language is English", async () => {
    await i18n.changeLanguage("en");
    expect(localizeRawErrorMessage("failed to open serial port /dev/ttyUSB0: Device or resource busy")).toBe(
      "Port /dev/ttyUSB0 is in use by another program. Close that program and connect again.",
    );
    expect(localizeRawErrorMessage("something odd")).toBe("Couldn't finish the task. Please try again in a moment.");
  });
});
