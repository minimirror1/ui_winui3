import { dateTimeText } from "@/lib/backendTraffic";
import type { BackendConnectionTestCodeDto } from "@/ipc/BackendConnectionTestCodeDto";
import type { BackendConnectionTestReportDto } from "@/ipc/BackendConnectionTestReportDto";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";
import type { BackendConnectionTestStepIdDto } from "@/ipc/BackendConnectionTestStepIdDto";

/** The ten step ids, in run order — drives the always-ten-rows list and the i18n parity test. */
export const CONNECTION_TEST_STEP_ORDER = [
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
] as const satisfies readonly BackendConnectionTestStepIdDto[];

/** Every `ConnectionTestCode` variant, so a test can assert i18n parity against the full set. */
export const CONNECTION_TEST_CODES = [
  "InvalidUrl",
  "InsecureScheme",
  "ClientBuildFailed",
  "DnsFailed",
  "TcpRefused",
  "TcpTimeout",
  "TcpFailed",
  "TlsFailed",
  "HttpTimeout",
  "HttpFailed",
  "Redirected",
  "AuthRejected",
  "AuthForbidden",
  "EndpointNotFound",
  "ServerError",
  "UnexpectedStatus",
  "InvalidResponse",
  "StoreNotFound",
  "PcNotFound",
  "MappingObjectsMissing",
  "SlowLatency",
  "ClockSkew",
  "NoDateHeader",
  "NoApiKey",
  "StoreNotConfigured",
  "SyncDisabled",
  "ServicesNotRunning",
  "NoMappings",
  "NotApplicable",
  "Timeout",
  "Cancelled",
  "Skipped",
  "PriorSkipped",
  "TlsUndetermined",
] as const satisfies readonly BackendConnectionTestCodeDto[];

export function stepLabelKey(id: BackendConnectionTestStepIdDto): string {
  return `BackendTest_Step_${id}`;
}

export function codeCauseKey(code: BackendConnectionTestCodeDto): string {
  return `BackendTest_Code_${code}`;
}

export function codeHintKey(code: BackendConnectionTestCodeDto): string {
  return `BackendTest_Hint_${code}`;
}

/** `elapsedMs !== null` rows use the status key verbatim; a row with no result yet is "Pending". */
export function statusLabelKey(status: BackendConnectionTestStepDto["status"] | "Pending"): string {
  return `BackendTest_Status_${status}`;
}

/** `ClockSkew`'s detail is `"skew {+/-N} s"` — pulls the signed integer back out for `{{seconds}}`. */
export function skewSecondsFromDetail(detail: string | null): number | null {
  if (!detail) {
    return null;
  }
  const match = /skew ([+-]?\d+) s/.exec(detail);
  return match ? Number.parseInt(match[1], 10) : null;
}

/** [EXTRA] `MappingObjectsMissing`'s detail is `"{N} of {M} mapped objects not in store"`. */
export function missingMappingsCountFromDetail(detail: string | null): number | null {
  if (!detail) {
    return null;
  }
  const match = /^(\d+) of \d+ mapped objects not in store$/.exec(detail);
  return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * Linux GTK's save dialog preselects the default filter's extension as the filename stem, so
 * typing a full path ending in `.txt` into the field can leave the dialog's own `.txt` appended
 * after it (e.g. `/tmp/server-connection-test.txt` → `/tmp/server-connection-test.txt.txt`).
 * Collapses that duplication back to one `.txt`, and adds a `.txt` only when the path has none at
 * all; any other path (including one that already ends in a single `.txt`) is left unchanged.
 */
export function normalizeTxtSavePath(path: string): string {
  if (/\.txt\.txt$/i.test(path)) {
    return path.slice(0, -4);
  }
  if (/\.txt$/i.test(path)) {
    return path;
  }
  return `${path}.txt`;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

function causeText(step: BackendConnectionTestStepDto, code: BackendConnectionTestCodeDto, t: Translate): string {
  const seconds = skewSecondsFromDetail(step.detail) ?? undefined;
  const count = missingMappingsCountFromDetail(step.detail) ?? undefined;
  return t(codeCauseKey(code), { seconds, count });
}

/**
 * One step's lines in the copyable log. A `Skip` row has nothing actionable to do about it, so its
 * cause is folded inline instead of getting the full 원인/조치 block a `Warn`/`Fail` row gets.
 */
function formatStepLines(step: BackendConnectionTestStepDto, t: Translate): string[] {
  const label = t(stepLabelKey(step.id));
  const statusText = t(statusLabelKey(step.status));
  let line = `[${statusText}] ${label}`;
  if (step.elapsedMs !== null) {
    line += ` — ${Math.round(step.elapsedMs)} ms`;
  }

  if (!step.code) {
    if (step.detail) {
      line += ` — ${step.detail}`;
    }
    return [line];
  }

  const cause = causeText(step, step.code, t);

  if (step.status === "Skip") {
    line += ` — ${step.detail ?? cause}`;
    return [line];
  }

  if (step.detail) {
    line += ` — ${step.detail}`;
  }

  const lines = [line, `       ${t("BackendTest_Cause_Label")}: ${cause}`];
  const hint = t(codeHintKey(step.code), { defaultValue: "" });
  if (hint) {
    lines.push(`       ${t("BackendTest_Hint_Label")}: ${hint}`);
  }
  return lines;
}

/**
 * The copyable diagnostic log — `docs/server-connection-test-plan.md` §5.4. Plain text, `\n`-joined,
 * no trailing newline, built entirely from the report plus i18n.
 */
export function formatConnectionTestLog(report: BackendConnectionTestReportDto, t: Translate): string {
  const lines: string[] = [
    `${t("BackendTest_LogTitle")} — ${dateTimeText(report.startedAtMs)}`,
    t("BackendTest_Target", {
      url: `${report.targetUrl} (${report.scheme} ${report.host}:${report.port})`,
    }),
    t("BackendTest_Credentials", {
      apiKey: t(report.apiKeyPresent ? "BackendTest_Credential_Set" : "BackendTest_Credential_Unset"),
      bearer: t(report.bearerPresent ? "BackendTest_Credential_Set" : "BackendTest_Credential_Unset"),
    }),
  ];

  for (const step of report.steps) {
    lines.push(...formatStepLines(step, t));
  }

  lines.push(
    `${t("BackendTest_Result_Label")}: ${t(`BackendTest_Overall_${report.overall}`, {
      totalMs: Math.round(report.totalMs),
    })}`,
  );

  return lines.join("\n");
}
