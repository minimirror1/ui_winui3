import type { FileListingDto } from "@/ipc/FileListingDto";
import type { GetFileDto } from "@/ipc/GetFileDto";
import type { SaveFileDto } from "@/ipc/SaveFileDto";
import type { VerifyFileDto } from "@/ipc/VerifyFileDto";
import { detailMessage, type DetailMessage } from "@/lib/detailMessage";

/**
 * The Files tab's results as translatable lines, keyed by the DTOs' `outcome` code
 * (`acc_protocol::firmware::File{List,Load,Save,Verify}Outcome::code`). The English/Korean message
 * fields the DTOs also carry are never shown; a missing or unknown `outcome` (older backend, hand-
 * built mock) is derived from the boolean flags instead, which is what the store did before.
 *
 * Text only: what the store *does* with a result (replace the tree, block saving) still follows
 * `success` / `isSaveBlocked` — the safety logic does not hinge on a display code.
 */

export const FILE_LIST_OUTCOMES = ["ok", "empty", "failed"] as const;
export const FILE_LOAD_OUTCOMES = ["loaded", "truncated", "failed"] as const;
export const FILE_SAVE_OUTCOMES = ["saved", "failed", "refusedTruncated"] as const;
export const FILE_VERIFY_OUTCOMES = ["matched", "mismatched", "failed"] as const;

function known<T extends string>(codes: readonly T[], outcome: string | null | undefined): T | null {
  return codes.includes(outcome as T) ? (outcome as T) : null;
}

export function listingStatus(dto: FileListingDto): DetailMessage {
  const outcome =
    known(FILE_LIST_OUTCOMES, dto.outcome) ??
    (!dto.success ? "failed" : dto.entries.length === 0 ? "empty" : "ok");
  switch (outcome) {
    case "ok":
      return detailMessage("DeviceDetail_Files_Loaded", { count: dto.entries.length });
    case "empty":
      return detailMessage("DeviceDetail_Files_Empty");
    case "failed":
      return detailMessage("DeviceDetail_Files_LoadFailed", undefined, dto.errorDetail);
  }
}

/** The warning for a read that produced nothing usable — also used when the IPC call throws. */
export const READ_FAILURE_WARNING: DetailMessage = detailMessage("DeviceDetail_Files_ReadFailureWarning");

function loadOutcome(dto: GetFileDto) {
  return (
    known(FILE_LOAD_OUTCOMES, dto.outcome) ??
    (!dto.success ? "failed" : dto.isTruncated ? "truncated" : "loaded")
  );
}

/** The status line for a GET_FILE result; `path` is the path that was requested. */
export function loadStatus(dto: GetFileDto, path: string): DetailMessage {
  switch (loadOutcome(dto)) {
    case "loaded":
      return detailMessage("DeviceDetail_Files_FileLoaded", { path });
    case "truncated":
      return detailMessage("DeviceDetail_Files_FileLoadedTruncated", { path });
    case "failed":
      return detailMessage("DeviceDetail_Files_FileLoadFailed", undefined, dto.errorDetail);
  }
}

/** Why saving is blocked after this read, or `null` when it is not. */
export function loadSaveBlockWarning(dto: GetFileDto): DetailMessage | null {
  switch (loadOutcome(dto)) {
    case "loaded":
      return null;
    case "truncated":
      return detailMessage("DeviceDetail_Files_TruncatedWarning", {
        deviceFileSize: dto.deviceFileSize,
        receivedBytes: dto.receivedBytes,
      });
    case "failed":
      return READ_FAILURE_WARNING;
  }
}

/** The status line for a SAVE_FILE result; `path` is the path that was sent. */
export function saveStatus(dto: SaveFileDto, path: string): DetailMessage {
  const outcome = known(FILE_SAVE_OUTCOMES, dto.outcome) ?? (dto.success ? "saved" : "failed");
  switch (outcome) {
    case "saved":
      return detailMessage("DeviceDetail_Files_Saved", { path: dto.confirmedPath || path });
    case "failed":
      return detailMessage("DeviceDetail_Files_SaveFailed", undefined, dto.errorDetail);
    case "refusedTruncated":
      // The backend's detail is a fixed Korean sentence saying the same thing — not diagnostic.
      return detailMessage("DeviceDetail_Files_SaveRefusedNotIntact", { path });
  }
}

/** The verification dialog's line for a VERIFY_FILE result. */
export function verifyResult(dto: VerifyFileDto): DetailMessage {
  const outcome =
    known(FILE_VERIFY_OUTCOMES, dto.outcome) ??
    (!dto.success ? "failed" : dto.matched ? "matched" : "mismatched");
  switch (outcome) {
    case "matched":
      return detailMessage("DeviceDetail_Files_VerifyMatch");
    case "mismatched":
      return detailMessage("DeviceDetail_Files_VerifyMismatch");
    case "failed":
      return detailMessage("DeviceDetail_Files_VerifyFailed", undefined, dto.errorDetail);
  }
}
