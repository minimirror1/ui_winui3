import type { BackendConnectionTestCodeDto } from "@/ipc/BackendConnectionTestCodeDto";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepIdDto } from "@/ipc/BackendConnectionTestStepIdDto";
import { classifyServerErrorDetailed, type DetailedServerErrorCategory } from "@/lib/serverErrorText";

/** `docs/wizard-ux-redesign.md` §C.2 — each maps to `RegWizard_Err_<key>_{Title,Solution}`. */
export type WizardErrorKey =
  | "Unauthorized"
  | "Forbidden"
  | "Network"
  | "Timeout"
  | "Tls"
  | "BadUrl"
  | "Insecure"
  | "NotFound"
  | "Conflict"
  | "BadRequest"
  | "Server"
  | "Offline"
  | "InvalidResponse"
  | "KeyStore"
  | "Unknown";

/** What an error block shows. `raw` goes only into its "자세히 보기" fold — never a key. */
export interface WizardError {
  key: WizardErrorKey;
  raw: string | null;
}

/** Every connection-test code, so a new Rust variant fails `tsc` here until it is classified. */
const TEST_CODE_KEY: Record<BackendConnectionTestCodeDto, WizardErrorKey> = {
  InvalidUrl: "BadUrl",
  InsecureScheme: "Insecure",
  ClientBuildFailed: "Unknown",
  DnsFailed: "Network",
  TcpRefused: "Network",
  TcpTimeout: "Timeout",
  TcpFailed: "Network",
  TlsFailed: "Tls",
  HttpTimeout: "Timeout",
  HttpFailed: "Network",
  Redirected: "InvalidResponse",
  AuthRejected: "Unauthorized",
  AuthForbidden: "Forbidden",
  EndpointNotFound: "NotFound",
  ServerError: "Server",
  UnexpectedStatus: "InvalidResponse",
  InvalidResponse: "InvalidResponse",
  StoreNotFound: "NotFound",
  PcNotFound: "NotFound",
  MappingObjectsMissing: "Unknown",
  SlowLatency: "Unknown",
  ClockSkew: "Unknown",
  NoDateHeader: "Unknown",
  // The key step only reaches this with no key at all — the fix is the same as a wrong one.
  NoApiKey: "Unauthorized",
  StoreNotConfigured: "Unknown",
  SyncDisabled: "Unknown",
  ServicesNotRunning: "Unknown",
  NoMappings: "Unknown",
  NotApplicable: "Unknown",
  Timeout: "Timeout",
  Cancelled: "Unknown",
  Skipped: "Unknown",
  PriorSkipped: "Unknown",
  TlsUndetermined: "Tls",
};

export function errorKeyForTestCode(code: BackendConnectionTestCodeDto): WizardErrorKey {
  return TEST_CODE_KEY[code];
}

const CATEGORY_KEY: Record<DetailedServerErrorCategory, WizardErrorKey> = {
  unauthorized: "Unauthorized",
  forbidden: "Forbidden",
  not_found: "NotFound",
  server_error: "Server",
  network: "Network",
  timeout: "Timeout",
  conflict: "Conflict",
  bad_request: "BadRequest",
  unknown: "Unknown",
};

export function rawErrorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A rejected catalog IPC (`Err(String)` — no HTTP status, only the body / transport text). */
export function classifyIpcError(err: unknown): WizardError {
  const raw = rawErrorText(err);
  return { key: CATEGORY_KEY[classifyServerErrorDetailed(null, raw)], raw: raw || null };
}

/** §C.1 — checked before every server call: offline skips the call entirely. */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export const OFFLINE_ERROR: WizardError = { key: "Offline", raw: null };

/** The result of judging a connection-test report for one wizard screen. */
export type ReportVerdict =
  | { kind: "ok"; ms: number | null }
  | { kind: "warn"; ms: number | null; error: WizardError }
  | { kind: "error"; error: WizardError };

const REACH_STEPS: readonly BackendConnectionTestStepIdDto[] = ["Config", "Dns", "Tcp", "Tls", "Http"];

function stepError(report: BackendConnectionTestReportDto, id: BackendConnectionTestStepIdDto): WizardError {
  const step = report.steps.find((candidate) => candidate.id === id);
  return {
    key: step?.code ? errorKeyForTestCode(step.code) : "Unknown",
    raw: step?.detail ?? null,
  };
}

/**
 * Screen 1 (§B.3): `Config`…`Http` all Pass/Warn passes; `Auth` and later are ignored here. A
 * Warn `InsecureScheme` (http://) passes with a warning.
 */
export function judgeServerReport(report: BackendConnectionTestReportDto): ReportVerdict {
  if (report.overall === "Cancelled") {
    return { kind: "error", error: { key: "Unknown", raw: null } };
  }
  // The first Fail names the cause (a `Tls` skipped as `TlsUndetermined` sits before the `Http`
  // failure that caused it); only then is a missing/skipped step an error. `Tls` skipped as
  // `NotApplicable` is a plain http:// target, not a failure.
  const failed = REACH_STEPS.find(
    (id) => report.steps.find((candidate) => candidate.id === id)?.status === "Fail",
  );
  if (failed) {
    return { kind: "error", error: stepError(report, failed) };
  }
  for (const id of REACH_STEPS) {
    const step = report.steps.find((candidate) => candidate.id === id);
    const passed =
      step && (step.status === "Pass" || step.status === "Warn" || step.code === "NotApplicable");
    if (!passed) {
      return { kind: "error", error: stepError(report, id) };
    }
  }
  const ms = report.steps.find((step) => step.id === "Http")?.elapsedMs ?? null;
  const insecure = report.steps.find((step) => step.code === "InsecureScheme" && step.status === "Warn");
  if (insecure) {
    return { kind: "warn", ms, error: { key: "Insecure", raw: insecure.detail } };
  }
  return { kind: "ok", ms };
}

/** Screen 2 (§B.4): reachability first, then the `Auth` step decides. */
export function judgeKeyReport(report: BackendConnectionTestReportDto): ReportVerdict {
  const reach = judgeServerReport(report);
  if (reach.kind === "error") {
    return reach;
  }
  const auth = report.steps.find((step) => step.id === "Auth");
  if (auth && (auth.status === "Pass" || auth.status === "Warn")) {
    return { kind: "ok", ms: auth.elapsedMs };
  }
  return { kind: "error", error: stepError(report, "Auth") };
}
