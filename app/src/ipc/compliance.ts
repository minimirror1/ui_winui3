import { invoke } from "@/ipc/invoke";
import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";

/** `commands::compliance` — the Inspect tab's firmware compliance test. One run at a time. */
export function deviceComplianceRun(deviceId: number, writeRestore: boolean): Promise<ComplianceReportDto> {
  return invoke<ComplianceReportDto>("device_compliance_run", { deviceId, writeRestore });
}

/** `false` when nothing is running. The run then returns the results reached so far. */
export function deviceComplianceCancel(): Promise<boolean> {
  return invoke<boolean>("device_compliance_cancel");
}
