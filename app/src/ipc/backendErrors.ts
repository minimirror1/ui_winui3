import i18n from "@/i18n";
import { classifyServerErrorDetailed } from "@/lib/serverErrorText";
import { isMessageCode, messageCodeKey, type MessageCode } from "@/ipc/MessageCode";

/**
 * Friendly ko/en text for the plain-English `Err(String)` a Rust command rejects with — every
 * `err.to_string()` / `#[error(...)]` / `format!` that crosses the IPC edge without a `*Code` DTO.
 * The raw string is kept as `detail` so diagnostics are never lost, only folded away.
 *
 * Rules are read top to bottom; the first match wins. Sources (Rust, read-only) are named per rule
 * so a wording change there can be traced back here.
 */

export type BackendErrorKind =
  | "notConnected"
  | "portBusy"
  | "portNotFound"
  | "accessDenied"
  | "portOpenFailed"
  | "linkLost"
  | "timeout"
  | "noResponse"
  | "badResponse"
  | "busy"
  | "serverUnreachable"
  | "auth"
  | "notFound"
  | "serverError"
  | "notConfigured"
  | "invalidInput"
  | "storage"
  | "unknown";

export interface BackendErrorDescription {
  key: string;
  params?: Record<string, string | number>;
  /** The raw backend text, untouched. */
  detail: string;
  kind: BackendErrorKind;
}

type Described = Omit<BackendErrorDescription, "detail">;

interface Rule {
  match: string | RegExp;
  /** `exact` (default for strings) or `prefix`; ignored for a RegExp. */
  mode?: "exact" | "prefix";
  describe: (match: RegExpExecArray | null, raw: string) => Described | null;
}

const fixed =
  (key: string, kind: BackendErrorKind) =>
  (): Described => ({ key, kind });

/**
 * `serialport::Error` descriptions after `failed to open serial port {port}: ` (acc-xbee `SerialError::Open`):
 * Windows FormatMessageW text in the OS language (ko/zh included, no `(os error N)` tail) or nix `desc()`.
 * Table with sources: backendErrors.test.ts `SERIAL_TABLE`.
 */
function describeSerialOpen(port: string, reason: string): Described {
  const params = { port };
  if (/access is denied|permission denied|os error (5|13)\b|액세스가 거부|拒绝访问/i.test(reason)) {
    return { key: "BackendError_PortAccessDenied", kind: "accessDenied", params };
  }
  if (/busy|in use|being used|os error (16|32)\b|사용 중|正在使用/i.test(reason)) {
    return { key: "BackendError_PortBusy", kind: "portBusy", params };
  }
  if (/cannot find|no such (file|device)|not found|does not exist|os error 2\b|찾을 수 없습니다|找不到/i.test(reason)) {
    return { key: "BackendError_PortNotFound", kind: "portNotFound", params };
  }
  return { key: "BackendError_PortOpenFailed", kind: "portOpenFailed", params };
}

/** A response body (JSON `errorCode`, HTML error page) or a bare HTTP status phrase. */
const HTTP_STATUS_PHRASE =
  /\b(400|401|403|404|409|422|5\d\d)\b\s*(bad request|unauthorized|forbidden|not found|conflict|unprocessable|internal server error|bad gateway|service unavailable|gateway time-?out)/i;

function describeServerBody(raw: string): Described | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("<") && !HTTP_STATUS_PHRASE.test(trimmed)) {
    return null;
  }
  switch (classifyServerErrorDetailed(null, trimmed)) {
    case "unauthorized":
      return { key: "BackendError_ServerUnauthorized", kind: "auth" };
    case "forbidden":
      return { key: "BackendError_ServerForbidden", kind: "auth" };
    case "not_found":
      return { key: "BackendError_ServerNotFound", kind: "notFound" };
    case "server_error":
      return { key: "BackendError_ServerError", kind: "serverError" };
    case "conflict":
    case "bad_request":
      return { key: "BackendError_ServerRejected", kind: "invalidInput" };
    default:
      return null;
  }
}

/** `INVALID_DAYS_ERROR_PREFIX` in `acc-protocol`'s `operating_hours.rs`; day codes (`"MON, SAT"`) follow. */
const INVALID_DAYS_ERROR_PREFIX =
  "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: ";

/** Kinds for the `MessageCode`s that arrive as `Err(String)`; the rest only travel in DTO fields. */
const MESSAGE_CODE_KINDS: Partial<Record<MessageCode, BackendErrorKind>> = {
  "savedDevices.readFailed": "storage",
  "savedDevices.corrupt": "storage",
  "savedDevices.newerVersion": "storage",
  "savedDevices.invalid": "invalidInput",
  "serial.safeMode": "notConfigured",
  "settings.folderUnknown": "storage",
};

/** Params a code's sentence needs, read back out of its English text (pinned by acc-core tests). */
function messageCodeParams(code: MessageCode, text: string): Record<string, string | number> | undefined {
  if (code === "savedDevices.newerVersion") {
    const found = /\bversion (\d+)\b/.exec(text);
    return found ? { found: Number(found[1]) } : undefined;
  }
  return undefined;
}

/** `[<code>] <English text>` — `acc_protocol::message_code::MessageCode::error`. */
const MESSAGE_CODE_ERROR = /^\[([a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*)\] ([\s\S]*)$/;

const RULES: Rule[] = [
  // `MessageCode::error` bodies (saved_devices, serial safe mode, settings folder) — before every
  // text rule, so an OS error quoted in the English text cannot steer the classification.
  {
    match: MESSAGE_CODE_ERROR,
    describe: (m) => {
      const code = m![1];
      if (!isMessageCode(code)) return null;
      const params = messageCodeParams(code, m![2]);
      return { key: messageCodeKey(code), kind: MESSAGE_CODE_KINDS[code] ?? "unknown", ...(params ? { params } : {}) };
    },
  },

  // --- Formerly `RAW_ERROR_I18N_KEYS` in invoke.ts ---
  // commands/connection_test.rs
  { match: "Connection test already running.", describe: fixed("BackendTest_AlreadyRunning", "busy") },
  // commands/compliance.rs
  { match: "Compliance test already running.", describe: fixed("Compliance_AlreadyRunning", "busy") },
  // commands/ops.rs `INCOMPLETE_WEEK_ERROR`
  { match: "Operating hours must cover all seven days.", describe: fixed("OperatingHours_Error_IncompleteWeek", "invalidInput") },
  {
    // Trimmed: `describeBackendError` trims its input, and the days always follow the prefix.
    match: INVALID_DAYS_ERROR_PREFIX.trimEnd(),
    mode: "prefix",
    describe: (_m, raw) => ({
      key: "BackendError_InvalidHoursDays",
      kind: "invalidInput",
      params: { days: raw.slice(INVALID_DAYS_ERROR_PREFIX.length) },
    }),
  },

  // acc-protocol proto.rs `InvalidDeviceId` — every unicast device command refuses 0 (host) and 255 (broadcast).
  { match: /^device id must be 1–254 \(got -?\d+\)$/, describe: fixed("BackendError_InvalidDeviceId", "invalidInput") },
  // acc-backend catalog.rs `BLANK_OBJECT_NAME` — creating an objet with a blank name is refused before any request.
  { match: "Object name must not be empty.", describe: fixed("BackendError_BlankObjectName", "invalidInput") },

  // --- Serial link ---
  // commands/device.rs `NOT_CONNECTED`
  { match: /^not connected to a serial port\.?$/i, describe: fixed("BackendError_NotConnected", "notConnected") },
  // acc-xbee error.rs `SerialError::Open`
  { match: /^failed to open serial port (\S+?):\s*(.*)$/is, describe: (m) => describeSerialOpen(m![1], m![2]) },
  // acc-xbee error.rs `SerialError::Write` / `Read`
  { match: /^serial (write|read) failed/i, describe: fixed("BackendError_LinkLost", "linkLost") },
  // acc-xbee error.rs `SerialError::Clear`
  { match: /^failed to clear serial buffers/i, describe: fixed("BackendError_SerialError", "portOpenFailed") },

  // --- Device answers ---
  // acc-protocol firmware.rs; commands/motion_files.rs "stopped answering after N attempts"
  { match: /no response from device|stopped answering/i, describe: fixed("BackendError_NoResponse", "noResponse") },
  // commands/ops.rs "Checksum mismatch."; commands/motion_files.rs "CRC32 mismatch …"
  { match: /checksum mismatch|crc32? mismatch/i, describe: fixed("BackendError_Corrupted", "badResponse") },
  // acc-protocol error_text.rs `unsupported_command` — a CMD_UNSUPPORTED (0xFD) answer: "Unsupported CMD 0x24 (ReadFileChunk)."
  {
    match: /^unsupported cmd (0x[0-9a-f]{2})\b/i,
    describe: (m) => ({ key: "BackendError_UnsupportedCommand", kind: "badResponse", params: { cmd: m![1] } }),
  },
  // acc-protocol error.rs `InvalidVersionPayload`
  {
    match: /^invalid version payload: expected (\d+) bytes, got (\d+)\.$/i,
    describe: (m) => ({
      key: "BackendError_InvalidVersionPayload",
      kind: "badResponse",
      params: { expected: Number(m![1]), actual: Number(m![2]) },
    }),
  },
  // acc-protocol error.rs payload variants;
  // commands/motion_files.rs "Malformed CMD_… response." / empty chunk; acc-protocol firmware.rs
  // `try_ok_payload` (bad header, short payload, non-OK status without a message)
  {
    match:
      /^(invalid (pong|operating-hours) payload|unsupported operating-hours payload version|operating-hours payload must contain seven days|invalid operating-hours day value|malformed .* response|device returned an empty chunk|invalid response header|incomplete response payload|device returned \S+ for \S+\.$)/i,
    describe: fixed("BackendError_BadDeviceResponse", "badResponse"),
  },

  // --- Busy ---
  // updater.rs
  { match: /^an update check or install is running/i, describe: fixed("BackendError_UpdateBusy", "busy") },
  { match: /already running|already in progress/i, describe: fixed("BackendError_AlreadyRunning", "busy") },

  // --- Configuration ---
  // commands/ops.rs
  { match: "Backend store id is not selected.", describe: fixed("BackendError_StoreNotSelected", "notConfigured") },
  // acc-backend http.rs `INVALID_BASE_URL` / `INVALID_REQUEST_URL`
  { match: /^backend (base|request) url is invalid\.?$/i, describe: fixed("BackendError_InvalidServerUrl", "notConfigured") },
  // acc-backend http.rs `INSECURE_BASE_URL`
  { match: /^backend base url must use https:\/\//i, describe: fixed("BackendError_InsecureServerUrl", "notConfigured") },
  // acc-backend monitoring.rs
  { match: "Backend sync disabled.", describe: fixed("BackendError_SyncDisabled", "notConfigured") },
  {
    match: /^no backend object mapping for device (\d+)\.?$/i,
    describe: (m) => ({ key: "BackendError_NoObjectMapping", kind: "notConfigured", params: { deviceId: Number(m![1]) } }),
  },

  // --- Server ---
  // acc-backend http.rs `transport_error` — must precede the generic timeout rule.
  { match: /^backend request timed out/i, describe: fixed("BackendError_ServerTimeout", "timeout") },
  // reqwest / OS connect failures (acc-backend `TransportError` = `reqwest::Error::to_string()`).
  {
    match:
      /error sending request|dns error|failed to lookup address|could not resolve|connection refused|actively refused|tcp connect error|no route to host|network is unreachable|os error 10061/i,
    describe: fixed("BackendError_ServerUnreachable", "serverUnreachable"),
  },
  // commands/backend.rs `ReqwestTransport::shared_command` — `reqwest::Error` of kind Builder
  // (TLS roots / proxy settings could not be loaded), so no request can be sent at all.
  { match: /^builder error\b/i, describe: fixed("BackendError_ServerUnreachable", "serverUnreachable") },
  // acc-backend http.rs `fetch`
  { match: /^backend response body is (empty|invalid)\.?$/i, describe: fixed("BackendError_ServerBadResponse", "badResponse") },
  // acc-backend http.rs `RESPONSE_TOO_LARGE` — "… size limit (8388608 bytes)."; the cap defaults to 8 MiB.
  {
    match: /^backend response body exceeds the size limit(?: \((\d+) bytes\))?/i,
    describe: (m) => ({
      key: "BackendError_ServerResponseTooLarge",
      kind: "badResponse",
      params: { maxMiB: m![1] ? Math.max(1, Math.round(Number(m![1]) / 1048576)) : 8 },
    }),
  },
  { match: /.*/s, describe: (_m, raw) => describeServerBody(raw) },

  // --- Generic timeout (after the server-specific one) ---
  { match: /timed out|timeout/i, describe: fixed("BackendError_Timeout", "timeout") },

  // --- Invalid input ---
  // Tauri's own argument check: "invalid args `deviceId` for command `device_ping`: …"
  { match: /^invalid args `deviceId`/i, describe: fixed("BackendError_InvalidDeviceId", "invalidInput") },
  // commands/device.rs / power.rs "Unknown … action: x"; acc-protocol `ValueOutOfRange`,
  // `UnsupportedDayOfWeek`, `ScheduleTooLong`; acc-core country.rs `InvalidCountryCode`
  // (settings.rs `apply_settings_patch`); other Tauri arg errors
  {
    match:
      /^invalid args `|^unknown (motion|power) action:|does not fit its wire field|^country code must be two ascii letters|^unsupported day of week:|^operating-hours schedule must not exceed seven days|is not an iso 3166-1 alpha-2 country code/i,
    describe: fixed("BackendError_InvalidInput", "invalidInput"),
  },

  // --- Local storage (acc-core settings.rs / secret.rs) ---
  {
    match: /^credential store error|^api key file store|^no persistent api key store/i,
    describe: fixed("BackendError_ApiKeyStore", "storage"),
  },
  { match: /^failed to (write|create settings directory|serialize settings)/i, describe: fixed("BackendError_SaveFailed", "storage") },
  // A bare OS error (`io::Error` / Win32 HRESULT, often Korean on a Korean Windows) from a file or
  // folder step: diagnostics.rs `traffic_export_log` ("{path}: {err}"), settings.rs
  // `settings_open_folder` (`create_dir_all`) and `open_path` (tauri-plugin-opener). After every
  // rule above, so serial / network / timeout OS errors keep their own sentence.
  { match: /\((os error \d+|0x[0-9a-f]{8})\)\.?$/i, describe: fixed("BackendError_FileSystem", "storage") },

  // Rust sends no Korean text any more (`hangul_literal_guard.rs`), but OS / library messages on a
  // Korean Windows can still be Korean (e.g. an io::Error inside an unclassified error) — shown as is.
  { match: /[가-힣]/, describe: (_m, raw) => ({ key: "BackendError_Raw", kind: "unknown", params: { text: raw } }) },
];

function matchRule(rule: Rule, raw: string): RegExpExecArray | null | false {
  if (typeof rule.match === "string") {
    const hit = rule.mode === "prefix" ? raw.startsWith(rule.match) : raw === rule.match;
    return hit ? null : false;
  }
  return rule.match.exec(raw) ?? false;
}

/** Classifies a raw backend error. Unknown text → `BackendError_Unknown` with the raw text as `detail`. */
export function describeBackendError(raw: string): BackendErrorDescription {
  const text = raw.trim();
  for (const rule of RULES) {
    const match = matchRule(rule, text);
    if (match === false) {
      continue;
    }
    const described = rule.describe(match, text);
    if (described) {
      return { ...described, detail: raw };
    }
  }
  return { key: "BackendError_Unknown", kind: "unknown", detail: raw };
}

/** Device refusals that read as a sentence of their own wherever the raw device text is shown. */
const LOCALIZED_DEVICE_DETAILS: readonly string[] = ["BackendError_UnsupportedCommand", "BackendError_InvalidVersionPayload"];

/**
 * A device's error text as it is shown beside a result ("Transfer failed: …", tooltips): an
 * unsupported CMD or a wrong-length version answer in the UI language, any other text as the device
 * worded it.
 */
export function deviceErrorDetail(raw: string): string {
  const description = describeBackendError(raw);
  return LOCALIZED_DEVICE_DETAILS.includes(description.key) ? backendErrorMessage(description) : raw;
}

/** The friendly text for a description, in the current UI language. */
export function backendErrorMessage(description: BackendErrorDescription): string {
  const params = { ...description.params };
  if (description.key === "BackendError_InvalidHoursDays" && typeof params.days === "string") {
    params.days = params.days
      .split(", ")
      .map((day) => i18n.t(`OperatingHours_Day_${day}`, { defaultValue: day }))
      .join(", ");
  }
  return i18n.t(description.key, params);
}
