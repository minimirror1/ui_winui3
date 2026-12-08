import { invoke } from "@tauri-apps/api/core";
import type { LegacyImportPreviewDto } from "./LegacyImportPreviewDto";
import type { LegacyImportResultDto } from "./LegacyImportResultDto";
import type { LegacyImportStatusDto } from "./LegacyImportStatusDto";
import type { LegacyRemovalResultDto } from "./LegacyRemovalResultDto";

/**
 * The one-time legacy (WinUI3/MSIX) settings import and removal offer. Bare `invoke` throughout:
 * the dialog shows a failure inline next to its buttons instead of a toast.
 */

/** What to show at startup; `supported` is false off Windows. */
export function legacyImportStatus(): Promise<LegacyImportStatusDto> {
  return invoke<LegacyImportStatusDto>("legacy_import_status");
}

/** Every legacy setting and what importing would do to it (secrets only flagged, never sent). */
export function legacyImportPreview(): Promise<LegacyImportPreviewDto> {
  return invoke<LegacyImportPreviewDto>("legacy_import_preview");
}

/** Imports (re-planned against the current files) and records the answer. */
export function legacyImportApply(): Promise<LegacyImportResultDto> {
  return invoke<LegacyImportResultDto>("legacy_import_apply");
}

/** "가져오지 않기", Esc or the close button. */
export function legacyImportDecline(): Promise<void> {
  return invoke<void>("legacy_import_decline");
}

/** Removes the legacy app for this user (PowerShell `Remove-AppxPackage`). */
export function legacyRemovalRun(): Promise<LegacyRemovalResultDto> {
  return invoke<LegacyRemovalResultDto>("legacy_removal_run");
}

/** "그대로 두기", Esc or the close button. */
export function legacyRemovalDecline(): Promise<void> {
  return invoke<void>("legacy_removal_decline");
}
