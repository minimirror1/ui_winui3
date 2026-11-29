import type { TFunction } from "i18next";
import type { BackendComparisonDto } from "@/ipc/BackendComparisonDto";
import type { BackendFieldComparisonDto } from "@/ipc/BackendFieldComparisonDto";
import { isMessageCode, messageCodeKey } from "@/ipc/MessageCode";
import { detailMessage, type DetailMessage } from "@/lib/detailMessage";

/**
 * `backend_compare` results in the UI language: the `MessageCode` (+ params) each row and the
 * summary carry (`acc_backend::compare`). An older backend without codes falls back to its own
 * message text, which is what the page showed before.
 */

/** The mismatch sentence for one row; empty when it matches. */
export function comparisonFieldText(t: TFunction, field: BackendFieldComparisonDto): string {
  if (field.isMatch) return "";
  if (isMessageCode(field.code)) return t(messageCodeKey(field.code), field.params ?? {});
  return field.message;
}

/** The summary line, as the status message the backend-settings store keeps. */
export function comparisonSummary(result: BackendComparisonDto): DetailMessage {
  if (isMessageCode(result.summaryCode)) return detailMessage(messageCodeKey(result.summaryCode));
  return detailMessage("BackendSettings_Status_CompareSummary", { text: result.summaryMessage });
}
