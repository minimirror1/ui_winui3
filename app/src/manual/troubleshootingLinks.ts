import type { BackendConnectionTestCodeDto } from "@/ipc/BackendConnectionTestCodeDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import type { BackendConnectionTestStepIdDto } from "@/ipc/BackendConnectionTestStepIdDto";
import type { BackendErrorDescription, BackendErrorKind } from "@/ipc/backendErrors";
import type { McuRebootOutcome } from "@/ipc/McuRebootOutcome";
import type { NotConfiguredReason, UpdateErrorStage } from "@/ipc/updater";
import type { ServerErrorCategory } from "@/lib/serverErrorText";
import type { WizardErrorKey } from "@/routes/backend-settings/ServerWizard/classifyWizardError";
import type {
  FILE_LIST_OUTCOMES,
  FILE_LOAD_OUTCOMES,
  FILE_SAVE_OUTCOMES,
  FILE_VERIFY_OUTCOMES,
} from "@/routes/device-detail/FilesTab/fileOutcomeText";
import type { OpsDeviceReadError } from "@/routes/operating-hours/opsErrorKey";
import type { ConnectError } from "@/stores/connectionStore";
import type { OpsSendBlockedReason } from "@/stores/operatingHours/selectors";

/**
 * Where an error's explanation lives in the `troubleshooting` manual topic (`ko/troubleshooting.md`,
 * same anchors in `en/`). Every anchor below is checked against both languages' rendered headings
 * by `troubleshootingLinks.test.ts`, so renaming a heading without updating this map fails the tests.
 * Records are keyed by the app's own unions, so a new variant fails `tsc` here until it has a home.
 */
export type TroubleshootingLink = { topicId: "troubleshooting"; anchor: string };

const link = (anchor: string): TroubleshootingLink => ({ topicId: "troubleshooting", anchor });

/** The page's top and its general "unknown error" item — the fallbacks. */
export const TROUBLESHOOTING_TOP = link("바로-가기");
export const TROUBLESHOOTING_UNKNOWN = link("일반-알-수-없음");

// --- Server connection test -------------------------------------------------------------------

export const CONNECTION_TEST_STEP_LINKS: Record<BackendConnectionTestStepIdDto, TroubleshootingLink> = {
  Config: link("서버-url"),
  Dns: link("서버-dns"),
  Tcp: link("서버-tcp"),
  Tls: link("서버-tls"),
  Http: link("서버-http"),
  Latency: link("서버-지연"),
  Auth: link("서버-인증"),
  Endpoint: link("서버-스토어"),
  Clock: link("서버-시각"),
  Sync: link("서버-동기화"),
};

/**
 * Codes whose item does not follow from the step they appear on (e.g. a 401 on `Endpoint` is an
 * API-key problem, an overall timeout can land on any step). `null` = the step's item.
 */
const CONNECTION_TEST_CODE_LINKS: Record<BackendConnectionTestCodeDto, TroubleshootingLink | null> = {
  InvalidUrl: null,
  InsecureScheme: null,
  ClientBuildFailed: null,
  DnsFailed: null,
  TcpRefused: null,
  TcpTimeout: null,
  TcpFailed: null,
  TlsFailed: null,
  HttpTimeout: link("서버-http"),
  HttpFailed: null,
  Redirected: null,
  AuthRejected: link("서버-인증"),
  AuthForbidden: link("서버-인증"),
  EndpointNotFound: null,
  ServerError: link("서버-http"),
  UnexpectedStatus: link("서버-http"),
  InvalidResponse: null,
  StoreNotFound: null,
  PcNotFound: null,
  MappingObjectsMissing: null,
  SlowLatency: null,
  ClockSkew: null,
  NoDateHeader: null,
  NoApiKey: null,
  StoreNotConfigured: null,
  SyncDisabled: null,
  ServicesNotRunning: null,
  NoMappings: null,
  NotApplicable: null,
  Timeout: link("서버-테스트-중단"),
  Cancelled: link("서버-테스트-중단"),
  Skipped: link("서버-테스트-중단"),
  PriorSkipped: link("서버-테스트-중단"),
  TlsUndetermined: null,
};

export function troubleshootingForConnectionTest(
  stepId: BackendConnectionTestStepIdDto,
  code?: BackendConnectionTestCodeDto | null,
): TroubleshootingLink {
  return (code ? CONNECTION_TEST_CODE_LINKS[code] : null) ?? CONNECTION_TEST_STEP_LINKS[stepId];
}

/**
 * The overall result line of a Fail/Warn run: the first failing step's item (a Warn step if none
 * failed). With no such step (the run ended before any step reported one) the "test stopped" item.
 */
export function troubleshootingForConnectionTestReport(
  steps: readonly Pick<BackendConnectionTestStepDto, "id" | "status" | "code">[],
): TroubleshootingLink {
  const step = steps.find((s) => s.status === "Fail") ?? steps.find((s) => s.status === "Warn");
  return step ? troubleshootingForConnectionTest(step.id, step.code) : link("서버-테스트-중단");
}

// --- Server wizard ----------------------------------------------------------------------------

export const WIZARD_ERROR_LINKS: Record<WizardErrorKey, TroubleshootingLink> = {
  Unauthorized: link("서버-인증"),
  Forbidden: link("서버-인증"),
  Network: link("서버-tcp"),
  Timeout: link("서버-http"),
  Tls: link("서버-tls"),
  BadUrl: link("서버-url"),
  Insecure: link("서버-url"),
  NotFound: link("서버-스토어"),
  Conflict: link("마법사-이름-중복"),
  BadRequest: link("마법사-입력값-거부"),
  Server: link("일반-서버-응답"),
  Offline: link("마법사-오프라인"),
  InvalidResponse: link("서버-http"),
  KeyStore: link("마법사-키-저장-실패"),
  Unknown: link("마법사-알-수-없음"),
};

// --- Backend errors (global toasts, inline errors) ----------------------------------------------

export const BACKEND_ERROR_KIND_LINKS: Record<BackendErrorKind, TroubleshootingLink> = {
  notConnected: link("시리얼-연결-끊김"),
  portBusy: link("시리얼-포트-사용-중"),
  portNotFound: link("시리얼-포트-없음"),
  accessDenied: link("시리얼-포트-사용-중"),
  portOpenFailed: link("시리얼-포트-열기-실패"),
  linkLost: link("시리얼-연결-끊김"),
  timeout: link("일반-시간-초과"),
  noResponse: link("일반-장치-응답"),
  badResponse: link("일반-장치-응답"),
  busy: link("일반-작업-중"),
  serverUnreachable: link("서버-tcp"),
  auth: link("서버-인증"),
  notFound: link("서버-스토어"),
  serverError: link("일반-서버-응답"),
  notConfigured: link("일반-설정-안-됨"),
  invalidInput: link("일반-입력값"),
  storage: link("일반-저장-실패"),
  unknown: TROUBLESHOOTING_UNKNOWN,
};

/** Keys whose `kind` is too coarse: a server body that failed to parse is not a device problem, etc. */
const BACKEND_ERROR_KEY_LINKS: Partial<Record<string, TroubleshootingLink>> = {
  BackendError_ApiKeyStore: link("일반-api-키-저장소"),
  BackendError_ServerBadResponse: link("일반-서버-응답"),
  "MessageCode_serial.safeMode": link("시리얼-포트-열기-실패"),
};

/** For a `describeBackendError` result (or a `ConnectError`); falls back to the unknown-error item. */
export function troubleshootingForBackendError(
  error: Pick<BackendErrorDescription, "key" | "kind">,
): TroubleshootingLink {
  return BACKEND_ERROR_KEY_LINKS[error.key] ?? BACKEND_ERROR_KIND_LINKS[error.kind] ?? TROUBLESHOOTING_UNKNOWN;
}

/** `classifyServerError` categories (server monitor, traffic log, backend settings status). */
export const SERVER_ERROR_CATEGORY_LINKS: Record<ServerErrorCategory, TroubleshootingLink> = {
  unauthorized: link("서버-인증"),
  forbidden: link("서버-인증"),
  not_found: link("서버-스토어"),
  server_error: link("일반-서버-응답"),
  network: link("서버-tcp"),
  unknown: TROUBLESHOOTING_UNKNOWN,
};

/** The "알 수 없는 오류" toast from `useGlobalErrorHooks`. */
export const GLOBAL_ERROR_LINK = TROUBLESHOOTING_UNKNOWN;

// --- Serial connect ---------------------------------------------------------------------------

export const LINK_LOST_LINK = link("시리얼-연결-끊김");

/** The connect/disconnect error block. A disconnect failure shares the "connection lost" item. */
export function troubleshootingForConnectError(
  error: Pick<ConnectError, "key" | "kind" | "operation">,
): TroubleshootingLink {
  if (error.operation === "disconnect") {
    return LINK_LOST_LINK;
  }
  // The connect hint text treats a timeout as "the port did not answer", not a device timeout.
  if (error.kind === "timeout" || error.kind === "noResponse") {
    return link("시리얼-포트-열기-실패");
  }
  return troubleshootingForBackendError(error);
}

// --- Device scan ------------------------------------------------------------------------------

/** Scan log `timeout` / `error` / `failed` lines and the missing-devices banner (incl. its out-of-range line). */
export type ScanTroubleshootOutcome = "noResponse" | "failed" | "missingSaved" | "outOfRange";

export const SCAN_LINKS: Record<ScanTroubleshootOutcome, TroubleshootingLink> = {
  noResponse: link("검색-응답-없음"),
  failed: link("검색-실패"),
  missingSaved: link("검색-누락-장치"),
  outOfRange: link("검색-누락-장치"),
};

// --- Motion file transfer ---------------------------------------------------------------------

/**
 * The failure `outcome` codes `motionResultText.ts` localizes (the test pins this list against its
 * `case` labels), plus the store's own pre-flight 2 MB refusal and the thrown-IPC messages.
 */
export type MotionFailureCode =
  | "pushUnconfirmed"
  | "pushNotStored"
  | "pushCrcMismatch"
  | "pushCancelled"
  | "pushPartialKept"
  | "pushNeedsChoice"
  | "pushValidationFailed"
  | "pushDeviceError"
  | "pullCrcMismatch"
  | "pullCancelled"
  | "pullGaveUp"
  | "pullDeviceError"
  | "listingFailed"
  | "sizeTooLarge"
  | "invalidName"
  | "pushError"
  | "pullError"
  | "listingError";

export const MOTION_LINKS: Record<MotionFailureCode, TroubleshootingLink> = {
  pushUnconfirmed: link("모션-저장-미확인"),
  pushNotStored: link("모션-저장-안-됨"),
  pushCrcMismatch: link("모션-저장-안-됨"),
  pushCancelled: link("모션-저장-안-됨"),
  pushPartialKept: link("모션-이어받기"),
  pushNeedsChoice: link("모션-이어받기"),
  pushValidationFailed: link("모션-전송-거부"),
  pushDeviceError: link("모션-장치-오류"),
  pullCrcMismatch: link("모션-수신-실패"),
  pullCancelled: link("모션-수신-실패"),
  pullGaveUp: link("모션-수신-실패"),
  pullDeviceError: link("모션-장치-오류"),
  listingFailed: link("모션-목록-실패"),
  sizeTooLarge: link("모션-전송-거부"),
  invalidName: link("모션-전송-거부"),
  pushError: link("모션-전송-오류"),
  pullError: link("모션-전송-오류"),
  listingError: link("모션-목록-실패"),
};

/** `motionTransferStore`'s `pushError`/`pullError` message keys (pre-flight refusals, thrown IPC). */
const MOTION_ERROR_KEY_CODES: Partial<Record<string, MotionFailureCode>> = {
  DeviceDetail_MotionSizeTooLarge: "sizeTooLarge",
  DeviceDetail_MotionInvalidName: "invalidName",
  DeviceDetail_Motion_pushError: "pushError",
  DeviceDetail_Motion_pullError: "pullError",
};

/**
 * A failed motion result `outcome` (or a store error message key); an unknown/absent one falls back
 * to `fallback`, the direction's generic transfer item.
 */
export function troubleshootingForMotion(
  codeOrKey: string | null | undefined,
  fallback: MotionFailureCode,
): TroubleshootingLink {
  const code = codeOrKey ? (MOTION_ERROR_KEY_CODES[codeOrKey] ?? codeOrKey) : fallback;
  return MOTION_LINKS[code as MotionFailureCode] ?? MOTION_LINKS[fallback];
}

// --- Device files (advanced) ------------------------------------------------------------------

type Failure<T extends readonly string[]> = Exclude<T[number], "ok" | "empty" | "loaded" | "saved" | "matched">;

export const FILE_LIST_LINKS: Record<Failure<typeof FILE_LIST_OUTCOMES>, TroubleshootingLink> = {
  failed: link("파일-불러오기-실패"),
};
export const FILE_LOAD_LINKS: Record<Failure<typeof FILE_LOAD_OUTCOMES>, TroubleshootingLink> = {
  truncated: link("파일-불러오기-실패"),
  failed: link("파일-불러오기-실패"),
};
export const FILE_SAVE_LINKS: Record<Failure<typeof FILE_SAVE_OUTCOMES>, TroubleshootingLink> = {
  failed: link("파일-저장-실패"),
  refusedTruncated: link("파일-저장-실패"),
};
export const FILE_VERIFY_LINKS: Record<Failure<typeof FILE_VERIFY_OUTCOMES>, TroubleshootingLink> = {
  mismatched: link("파일-검증-실패"),
  failed: link("파일-검증-실패"),
};

/** The `DetailMessage` keys the Files tab shows for a failed list/load/save/verify (`fileOutcomeText.ts`, store catches). */
const FILE_MESSAGE_LINKS: Partial<Record<string, TroubleshootingLink>> = {
  DeviceDetail_Files_LoadFailed: FILE_LIST_LINKS.failed,
  DeviceDetail_Files_FileLoadedTruncated: FILE_LOAD_LINKS.truncated,
  DeviceDetail_Files_TruncatedWarning: FILE_LOAD_LINKS.truncated,
  DeviceDetail_Files_FileLoadFailed: FILE_LOAD_LINKS.failed,
  DeviceDetail_Files_ReadFailureWarning: FILE_LOAD_LINKS.failed,
  DeviceDetail_Files_SaveFailed: FILE_SAVE_LINKS.failed,
  DeviceDetail_Files_SaveRefusedNotIntact: FILE_SAVE_LINKS.refusedTruncated,
  DeviceDetail_Files_VerifyMismatch: FILE_VERIFY_LINKS.mismatched,
  DeviceDetail_Files_VerifyFailed: FILE_VERIFY_LINKS.failed,
};

/** `null` for a Files tab message that is not a failure (loaded, saved, matched, refreshing…). */
export function troubleshootingForFileMessage(key: string | null | undefined): TroubleshootingLink | null {
  return (key && FILE_MESSAGE_LINKS[key]) || null;
}

// --- Power relay ------------------------------------------------------------------------------

/** The `DetailMessage` keys `deviceDetailStore` sets as `powerStatusMessage` on failure. */
export type PowerErrorKey =
  | "DeviceDetail_Power_UnlockFailed"
  | "DeviceDetail_Power_Refused"
  | "DeviceDetail_Power_Failed"
  | "DeviceDetail_Power_ClearErrorFailed";

export const POWER_LINKS: Record<PowerErrorKey, TroubleshootingLink> = {
  DeviceDetail_Power_UnlockFailed: link("전원-잠금-거부"),
  DeviceDetail_Power_Refused: link("전원-잠금-거부"),
  DeviceDetail_Power_Failed: link("전원-실패"),
  DeviceDetail_Power_ClearErrorFailed: link("전원-에러-클리어-실패"),
};

/** `powerStatusMessage`'s key → its item; `null` for a key that is not one of the failures. */
export function troubleshootingForPowerMessage(key: string | null | undefined): TroubleshootingLink | null {
  return key && key in POWER_LINKS ? POWER_LINKS[key as PowerErrorKey] : null;
}

/** How an MCU reboot can end other than with the device back (`McuRebootOutcome`, or `failed`). */
export const MCU_REBOOT_LINKS: Record<
  Exclude<McuRebootOutcome, "returned"> | "failed",
  TroubleshootingLink
> = {
  locked: link("전원-잠금-거부"),
  noResponse: link("전원-재부팅-미확인"),
  notReturned: link("전원-재부팅-미확인"),
  unsupported: link("전원-재부팅-미지원"),
  refused: link("전원-재부팅-미지원"),
  failed: link("전원-실패"),
};

// --- Operating hours --------------------------------------------------------------------------

export const OPS_DEVICE_READ_LINKS: Record<OpsDeviceReadError, TroubleshootingLink> = {
  noResponse: link("운영시간-장치-오류"),
  deviceError: link("운영시간-장치-오류"),
  notStored: link("운영시간-장치-오류"),
};

export const OPS_SEND_BLOCKED_LINKS: Record<OpsSendBlockedReason, TroubleshootingLink> = {
  notLoaded: link("운영시간-서버-로드"),
  loadFailed: link("운영시간-서버-로드"),
  equalTimes: link("운영시간-잘못된-시간"),
  invalidTimes: link("운영시간-잘못된-시간"),
};

/** Failures without an app union of their own: server load/save, bad times, sends and compares. */
export type OpsTroubleshootError =
  | "serverLoadFailed"
  | "storeNotSelected"
  | "invalidTime"
  | "sendFailed"
  | "mismatch"
  | "batchFailed";

export const OPS_LINKS: Record<OpsTroubleshootError, TroubleshootingLink> = {
  serverLoadFailed: link("운영시간-서버-로드"),
  storeNotSelected: link("운영시간-서버-로드"),
  invalidTime: link("운영시간-잘못된-시간"),
  sendFailed: link("운영시간-장치-오류"),
  mismatch: link("운영시간-불일치"),
  batchFailed: link("운영시간-불일치"),
};

// --- Update -----------------------------------------------------------------------------------

export const UPDATE_STAGE_LINKS: Record<UpdateErrorStage, TroubleshootingLink> = {
  dns: link("업데이트-연결"),
  tcp: link("업데이트-연결"),
  tls: link("업데이트-연결"),
  http: link("업데이트-연결"),
  manifest: link("업데이트-서명"),
  signature: link("업데이트-서명"),
  download: link("업데이트-설치"),
  install: link("업데이트-설치"),
  config: link("업데이트-설정"),
};

export const UPDATE_NOT_CONFIGURED_LINKS: Record<NotConfiguredReason, TroubleshootingLink> = {
  emptyPubkey: link("업데이트-설정"),
  invalidPubkey: link("업데이트-설정"),
  noEndpoints: link("업데이트-설정"),
};

/** An update failure; without a stage (or with one the app does not know yet) the group intro. */
export function troubleshootingForUpdate(stage?: UpdateErrorStage | null): TroubleshootingLink {
  return (stage ? UPDATE_STAGE_LINKS[stage] : undefined) ?? link("업데이트-오류");
}

// --- Single-item sources ----------------------------------------------------------------------

export const TIME_SYNC_FAILURE_LINK = link("시간-동기화-실패-오류");
export const VERSION_QUERY_FAILURE_LINK = link("버전-조회-실패");
export const STOP_ALL_FAILURE_LINK = link("전체-정지-실패");

/** Every anchor this module can return — what the tests check against the topic's headings. */
export const ALL_TROUBLESHOOTING_LINKS: readonly TroubleshootingLink[] = [
  TROUBLESHOOTING_TOP,
  TROUBLESHOOTING_UNKNOWN,
  ...Object.values(CONNECTION_TEST_STEP_LINKS),
  ...Object.values(CONNECTION_TEST_CODE_LINKS).filter((value): value is TroubleshootingLink => value !== null),
  ...Object.values(WIZARD_ERROR_LINKS),
  ...Object.values(BACKEND_ERROR_KIND_LINKS),
  ...Object.values(BACKEND_ERROR_KEY_LINKS).filter((value): value is TroubleshootingLink => value !== undefined),
  ...Object.values(SERVER_ERROR_CATEGORY_LINKS),
  GLOBAL_ERROR_LINK,
  LINK_LOST_LINK,
  link("시리얼-포트-열기-실패"),
  ...Object.values(SCAN_LINKS),
  ...Object.values(MOTION_LINKS),
  ...Object.values(FILE_LIST_LINKS),
  ...Object.values(FILE_LOAD_LINKS),
  ...Object.values(FILE_SAVE_LINKS),
  ...Object.values(FILE_VERIFY_LINKS),
  ...Object.values(POWER_LINKS),
  ...Object.values(MCU_REBOOT_LINKS),
  ...Object.values(OPS_DEVICE_READ_LINKS),
  ...Object.values(OPS_SEND_BLOCKED_LINKS),
  ...Object.values(OPS_LINKS),
  ...Object.values(UPDATE_STAGE_LINKS),
  ...Object.values(UPDATE_NOT_CONFIGURED_LINKS),
  troubleshootingForUpdate(null),
  TIME_SYNC_FAILURE_LINK,
  VERSION_QUERY_FAILURE_LINK,
  STOP_ALL_FAILURE_LINK,
];
