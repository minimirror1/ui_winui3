import { describe, expect, it } from "vitest";
import {
  classifyServerError,
  serverErrorMessageKey,
  serverErrorRawDetail,
  stripHtml,
} from "./serverErrorText";

describe("classifyServerError", () => {
  it("classifies a 401 status as unauthorized", () => {
    expect(classifyServerError(401, "")).toBe("unauthorized");
  });

  it("classifies an UNAUTHORIZED errorCode body even without a status", () => {
    expect(classifyServerError(null, '{"errorCode":"UNAUTHORIZED","message":"no token"}')).toBe(
      "unauthorized",
    );
  });

  it("classifies a 403 status as forbidden", () => {
    expect(classifyServerError(403, "")).toBe("forbidden");
  });

  it("infers the status from a raw HTML error page when no explicit status is given", () => {
    expect(
      classifyServerError(
        null,
        "<html><head><title>403 Forbidden</title></head><body>403 Forbidden</body></html>",
      ),
    ).toBe("forbidden");
    expect(classifyServerError(undefined, "<html><body>404 Not Found</body></html>")).toBe("not_found");
    expect(classifyServerError(null, "<html><body>500 Internal Server Error</body></html>")).toBe(
      "server_error",
    );
  });

  it("classifies a FORBIDDEN errorCode body as forbidden", () => {
    expect(classifyServerError(null, '{"errorCode":"FORBIDDEN"}')).toBe("forbidden");
  });

  it("classifies a 404 status as not_found", () => {
    expect(classifyServerError(404, "")).toBe("not_found");
  });

  it("classifies any 5xx status as server_error", () => {
    expect(classifyServerError(500, "")).toBe("server_error");
    expect(classifyServerError(503, "")).toBe("server_error");
  });

  it("classifies a timeout/connection-refused transport message with no status as network", () => {
    expect(classifyServerError(null, "Resource temporarily unavailable (os error 11)")).toBe("network");
    expect(classifyServerError(undefined, "operation timed out")).toBe("network");
    expect(classifyServerError(null, "connection refused")).toBe("network");
  });

  it("falls back to unknown for anything else", () => {
    expect(classifyServerError(null, "some unexpected text")).toBe("unknown");
    expect(classifyServerError(200, "OK")).toBe("unknown");
  });
});

describe("serverErrorMessageKey", () => {
  it("maps each category to its own i18n key", () => {
    expect(serverErrorMessageKey("unauthorized")).toBe("ServerError_Unauthorized");
    expect(serverErrorMessageKey("forbidden")).toBe("ServerError_Forbidden");
    expect(serverErrorMessageKey("not_found")).toBe("ServerError_NotFound");
    expect(serverErrorMessageKey("server_error")).toBe("ServerError_ServerError");
    expect(serverErrorMessageKey("network")).toBe("ServerError_Network");
    expect(serverErrorMessageKey("unknown")).toBe("ServerError_Unknown");
  });
});

describe("stripHtml", () => {
  it("removes tags and collapses whitespace", () => {
    expect(stripHtml("<html>\n<body>  403   Forbidden  </body>\n</html>")).toBe("403 Forbidden");
  });
});

describe("serverErrorRawDetail", () => {
  it("strips HTML but keeps the raw text otherwise intact", () => {
    expect(serverErrorRawDetail('{"errorCode":"UNAUTHORIZED"}')).toBe('{"errorCode":"UNAUTHORIZED"}');
    expect(serverErrorRawDetail("<body>403 Forbidden</body>")).toBe("403 Forbidden");
  });

  it("returns null for empty or missing messages", () => {
    expect(serverErrorRawDetail(null)).toBeNull();
    expect(serverErrorRawDetail(undefined)).toBeNull();
    expect(serverErrorRawDetail("")).toBeNull();
  });
});
