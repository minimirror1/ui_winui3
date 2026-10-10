import { describe, expect, it } from "vitest";
import {
  dateTimeText,
  durationText,
  formatTrafficEntries,
  phaseLabelKey,
  statusCodeText,
  timestampText,
} from "./backendTraffic";
import type { BackendTrafficEntryDto } from "@/ipc/BackendTrafficEntryDto";

function entry(overrides: Partial<BackendTrafficEntryDto> = {}): BackendTrafficEntryDto {
  return {
    timestampMs: new Date(2026, 4, 11, 10, 0, 0, 123).getTime(),
    phase: "Response",
    method: "GET",
    path: "/v1/service/objects/obj-1/power",
    statusCode: 200,
    durationMs: 12,
    message: 'SSE data: {"power_status":"ON"}',
    ...overrides,
  };
}

describe("timestampText", () => {
  it("formats HH:mm:ss.fff in local time", () => {
    expect(timestampText(new Date(2026, 4, 11, 10, 0, 0, 123).getTime())).toBe("10:00:00.123");
  });
});

describe("dateTimeText", () => {
  it("formats yyyy-MM-dd HH:mm:ss in local time", () => {
    expect(dateTimeText(new Date(2026, 4, 11, 10, 0, 0, 123).getTime())).toBe("2026-05-11 10:00:00");
  });

  it("returns '-' when absent", () => {
    expect(dateTimeText(null)).toBe("-");
  });
});

describe("statusCodeText", () => {
  it("returns the code or '-'", () => {
    expect(statusCodeText(200)).toBe("200");
    expect(statusCodeText(null)).toBe("-");
  });
});

describe("durationText", () => {
  it("formats '{ms:0} ms' or '-'", () => {
    expect(durationText(12)).toBe("12 ms");
    expect(durationText(null)).toBe("-");
  });
});

describe("phaseLabelKey", () => {
  it("maps each wire phase to the shared count-card i18n key", () => {
    expect(phaseLabelKey("Request")).toBe("ServerMonitor_Count_Request");
    expect(phaseLabelKey("Response")).toBe("ServerMonitor_Count_Response");
    expect(phaseLabelKey("Error")).toBe("ServerMonitor_Count_Error");
  });
});

describe("formatTrafficEntries", () => {
  it("returns an empty string for an empty list", () => {
    expect(formatTrafficEntries([])).toBe("");
  });

  // Pins `ServerMonitorViewModelTests.FormatTrafficEntries_ProducesTabSeparatedCopyText` exactly.
  it("produces the tab-separated copy text from the legacy fixture", () => {
    const text = formatTrafficEntries([entry()]);

    expect(text).toContain("Time\tPhase\tMethod\tPath\tStatus\tDuration\tMessage");
    expect(text).toContain(
      '10:00:00.123\tResponse\tGET\t/v1/service/objects/obj-1/power\t200\t12 ms\tSSE data: {"power_status":"ON"}',
    );
    expect(text.endsWith("\n")).toBe(false);
  });

  it("normalizes \\r and \\n in the message cell", () => {
    const text = formatTrafficEntries([entry({ message: "line1\r\nline2" })]);
    expect(text).toContain("line1\\r\\nline2");
  });

  it("renders request rows with '-' status and duration", () => {
    const text = formatTrafficEntries([
      entry({ phase: "Request", statusCode: null, durationMs: null, message: "Request sent" }),
    ]);
    const [, row] = text.split("\n");
    expect(row).toBe(
      "10:00:00.123\tRequest\tGET\t/v1/service/objects/obj-1/power\t-\t-\tRequest sent",
    );
  });
});
