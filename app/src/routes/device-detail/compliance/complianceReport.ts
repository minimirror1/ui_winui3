import type { TFunction } from "i18next";
import type { ComplianceNoteDto } from "@/ipc/ComplianceNoteDto";
import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";
import type { ComplianceRowDto } from "@/ipc/ComplianceRowDto";

/** `0x07 GetVersion`. */
export function commandName(row: { opcode: number; command: string }): string {
  return `0x${row.opcode.toString(16).toUpperCase().padStart(2, "0")} ${row.command}`;
}

export function noteText(t: TFunction, note: ComplianceNoteDto): string {
  return t(`Compliance_Note_${note.code}`, note.params);
}

/** Every piece of a row's evidence, in one line. */
function evidenceText(t: TFunction, row: ComplianceRowDto): string {
  return row.notes.map((note) => noteText(t, note)).join(" / ");
}

const CSV_COLUMNS = [
  "tested_at",
  "device_id",
  "target",
  "target_text",
  "write_restore",
  "cancelled",
  "firmware_version",
  "protocol_version",
  "opcode",
  "command",
  "verdict",
  "verdict_text",
  "confidence",
  "confidence_text",
  "requests_sent",
  "evidence",
] as const;

function csvField(value: string | number | boolean | null): string {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

/**
 * One line per command. The column names and codes are the same in every language; the `_text`
 * and `evidence` columns follow the UI. Starts with a BOM so Excel reads the UTF-8.
 */
export function complianceCsv(report: ComplianceReportDto, t: TFunction): string {
  const testedAt = new Date(report.startedAtMs).toISOString();
  const lines = report.rows.map((row) =>
    [
      testedAt,
      report.deviceId,
      report.target,
      t(`Compliance_Target_${report.target}`),
      report.writeRestore,
      report.cancelled,
      report.firmwareVersion,
      report.protocolVersion,
      commandName(row).slice(0, 4),
      row.command,
      row.verdict,
      t(`Compliance_Verdict_${row.verdict}`),
      row.confidence,
      t(`Compliance_Confidence_${row.confidence}`),
      row.exchanges.length,
      evidenceText(t, row),
    ]
      .map(csvField)
      .join(","),
  );
  return `\uFEFF${[CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`;
}

/** The whole report as the backend built it (every request and response), with what it ran on spelled out. */
export function complianceJson(report: ComplianceReportDto, t: TFunction): string {
  const targetText = t(`Compliance_Target_${report.target}`);
  return `${JSON.stringify({ targetText, testedAt: new Date(report.startedAtMs).toISOString(), ...report }, null, 2)}\n`;
}
