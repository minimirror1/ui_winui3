import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";

/** A two-row report from ACC's virtual device, for tests. */
export function complianceReport(): ComplianceReportDto {
  return {
    deviceId: 3,
    startedAtMs: 1_800_000_000_000,
    finishedAtMs: 1_800_000_004_000,
    appVersion: "1.1.20",
    target: "virtual_fixture",
    link: "virtual",
    writeRestore: false,
    cancelled: false,
    firmwareVersion: null,
    protocolVersion: null,
    deviceKind: null,
    unknownReply: "unsupported",
    lengthCheckConfirmed: true,
    notes: [],
    calibration: [],
    rows: [
      {
        opcode: 7,
        command: "GetVersion",
        verdict: "missing",
        confidence: "high",
        notes: [{ code: "unknown_command", params: {} }],
        exchanges: [],
      },
      {
        opcode: 16,
        command: "GetMotors",
        verdict: "mock_suspected",
        confidence: "high",
        notes: [
          { code: "seed_motors", params: {} },
          { code: "motor_count", params: { count: "3" } },
        ],
        exchanges: [
          {
            purpose: "request",
            requestHex: "00 03 10 00 00",
            outcome: "ok",
            errorCode: null,
            responseHex: "03 00 10 00 01 00 03",
            latencyMs: 20,
            atMs: 100,
          },
        ],
      },
    ],
  };
}
