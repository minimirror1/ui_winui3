/**
 * Friendly Korean/English text for the raw backend errors that otherwise leak straight to the
 * screen — a response body like `{"errorCode":"UNAUTHORIZED",...}`, a raw HTML error page body
 * (`"<html>...403 Forbidden...</html>"`), or a bare transport failure string. Used wherever a
 * server error reaches the UI: the server traffic log, the server status panel, and the backend
 * settings status message. The raw text is never discarded — callers keep it around for a
 * disclosure or a `title` tooltip so diagnostics are not lost, only de-emphasized.
 */

export type ServerErrorCategory =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "server_error"
  | "network"
  | "unknown";

/** Pulls `errorCode` out of a raw JSON error body, e.g. `{"errorCode":"UNAUTHORIZED", ...}`. */
function parsedErrorCode(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as Record<string, unknown>).errorCode === "string"
    ) {
      return ((parsed as Record<string, unknown>).errorCode as string).toUpperCase();
    }
  } catch {
    // Not JSON — an HTML error page or a plain transport message falls through below.
  }
  return null;
}

function looksLikeNetworkFailure(raw: string | null | undefined): boolean {
  if (!raw) {
    return false;
  }
  return /timed out|timeout|connection refused|could not resolve|dns|unreachable|os error/i.test(raw);
}

/**
 * Some callers (e.g. the server status panel) only have the raw message, not a parsed HTTP status
 * — but a raw HTML error page commonly spells its own status out (`"403 Forbidden"`,
 * `"404 Not Found"`), so that is the fallback source when no explicit status is given.
 */
function inferredStatusFromText(raw: string | null | undefined): number | null {
  if (!raw) {
    return null;
  }
  const match = /\b(401|403|404|50\d)\b/.exec(raw);
  return match ? Number.parseInt(match[1], 10) : null;
}

/** Classifies a raw backend error (HTTP status and/or response body) for display. */
export function classifyServerError(
  statusCode: number | null | undefined,
  rawMessage: string | null | undefined,
): ServerErrorCategory {
  const status = typeof statusCode === "number" ? statusCode : inferredStatusFromText(rawMessage);
  const errorCode = parsedErrorCode(rawMessage);

  if (status === 401 || errorCode === "UNAUTHORIZED") {
    return "unauthorized";
  }
  if (status === 403 || errorCode === "FORBIDDEN") {
    return "forbidden";
  }
  if (status === 404) {
    return "not_found";
  }
  if (status !== null && status >= 500) {
    return "server_error";
  }
  if (status === null && looksLikeNetworkFailure(rawMessage)) {
    return "network";
  }
  return "unknown";
}

/**
 * [`classifyServerError`]'s categories plus the three the setup wizard needs to tell apart:
 * `conflict` (409 / duplicate `errorCode`), `bad_request` (400/422 / validation `errorCode`) and
 * `timeout` (split out of `network`). A separate function so the existing callers' results stay
 * exactly as they were.
 */
export type DetailedServerErrorCategory = ServerErrorCategory | "conflict" | "bad_request" | "timeout";

const CONFLICT_CODES = new Set(["CONFLICT", "DUPLICATE", "ALREADY_EXISTS"]);
const BAD_REQUEST_CODES = new Set(["BAD_REQUEST", "VALIDATION_ERROR"]);

function inferredDetailedStatusFromText(raw: string | null | undefined): number | null {
  if (!raw) {
    return null;
  }
  const match = /\b(400|401|403|404|409|422|50\d)\b/.exec(raw);
  return match ? Number.parseInt(match[1], 10) : null;
}

/** Like [`classifyServerError`], with `conflict`, `bad_request` and `timeout` told apart. */
export function classifyServerErrorDetailed(
  statusCode: number | null | undefined,
  rawMessage: string | null | undefined,
): DetailedServerErrorCategory {
  const status = typeof statusCode === "number" ? statusCode : inferredDetailedStatusFromText(rawMessage);
  const errorCode = parsedErrorCode(rawMessage);

  if (status === 401 || errorCode === "UNAUTHORIZED") {
    return "unauthorized";
  }
  if (status === 403 || errorCode === "FORBIDDEN") {
    return "forbidden";
  }
  if (status === 409 || (errorCode !== null && CONFLICT_CODES.has(errorCode))) {
    return "conflict";
  }
  if (
    status === 400 ||
    status === 422 ||
    (errorCode !== null && (BAD_REQUEST_CODES.has(errorCode) || errorCode.startsWith("INVALID_")))
  ) {
    return "bad_request";
  }
  if (status === 404 || errorCode === "NOT_FOUND") {
    return "not_found";
  }
  if (status !== null && status >= 500) {
    return "server_error";
  }
  if (status === null && rawMessage && /timed out|timeout/i.test(rawMessage)) {
    return "timeout";
  }
  if (status === null && looksLikeNetworkFailure(rawMessage)) {
    return "network";
  }
  return "unknown";
}

const MESSAGE_KEY: Record<ServerErrorCategory, string> = {
  unauthorized: "ServerError_Unauthorized",
  forbidden: "ServerError_Forbidden",
  not_found: "ServerError_NotFound",
  server_error: "ServerError_ServerError",
  network: "ServerError_Network",
  unknown: "ServerError_Unknown",
};

/** The i18n key for a friendly message describing `category`. */
export function serverErrorMessageKey(category: ServerErrorCategory): string {
  return MESSAGE_KEY[category];
}

/** Strips tags from an HTML error page body (e.g. a raw "403 Forbidden" page) and collapses whitespace. */
export function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The raw text to keep around for a fold/tooltip — HTML stripped, `null` when there is nothing to show. */
export function serverErrorRawDetail(rawMessage: string | null | undefined): string | null {
  if (!rawMessage) {
    return null;
  }
  const stripped = stripHtml(rawMessage);
  return stripped.length > 0 ? stripped : null;
}
