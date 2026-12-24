import type { TFunction } from "i18next";
import { deviceErrorDetail } from "@/ipc/backendErrors";
import type { MotionFileListingDto } from "@/ipc/MotionFileListingDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import { formatByteSize } from "@/lib/format";

/**
 * Localizes a push transfer result. Falls back to `dto.statusMessage` (English) when
 * `outcome` is absent or unrecognized — this keeps old mocks and log replays readable
 * and means unknown future codes degrade gracefully rather than going silent.
 */
export function pushResultText(dto: MotionPushDto, t: TFunction): string {
  switch (dto.outcome) {
    case "pushStoredMatched":
      return t("DeviceDetail_Motion_pushStoredMatched");
    case "pushStoredVerified":
      return t("DeviceDetail_Motion_pushStoredVerified");
    case "pushUnconfirmed":
      return t("DeviceDetail_Motion_pushUnconfirmed");
    case "pushNotStored":
      return t("DeviceDetail_Motion_pushNotStored");
    case "pushCrcMismatch":
      return t("DeviceDetail_Motion_pushCrcMismatch");
    case "pushCancelled":
      return t("DeviceDetail_Motion_pushCancelled");
    case "pushPartialKept":
      return t("DeviceDetail_Motion_pushPartialKept", { size: formatByteSize(dto.keptBytes ?? 0) });
    case "pushNeedsChoice":
      return t("DeviceDetail_Motion_pushNeedsChoice");
    case "pushValidationFailed":
      return t("DeviceDetail_Motion_pushValidationFailed", { detail: deviceErrorDetail(dto.errorDetail) });
    case "pushDeviceError":
      return t("DeviceDetail_Motion_pushDeviceError", { detail: deviceErrorDetail(dto.errorDetail) });
    default:
      return dto.statusMessage;
  }
}

/**
 * Localizes a pull transfer result. Falls back to `dto.statusMessage` for unknown outcomes.
 */
export function pullResultText(dto: MotionPullDto, t: TFunction): string {
  switch (dto.outcome) {
    case "pullOk":
      return t("DeviceDetail_Motion_pullOk", { size: dto.size });
    case "pullCrcMismatch":
      return t("DeviceDetail_Motion_pullCrcMismatch");
    case "pullCancelled":
      return t("DeviceDetail_Motion_pullCancelled");
    case "pullGaveUp":
      return t("DeviceDetail_Motion_pullGaveUp");
    case "pullDeviceError":
      return t("DeviceDetail_Motion_pullDeviceError", { detail: deviceErrorDetail(dto.errorDetail) });
    default:
      return dto.statusMessage;
  }
}

/**
 * Localizes a file listing status. Falls back to `dto.statusMessage` for unknown outcomes.
 */
export function listingStatusText(dto: MotionFileListingDto, t: TFunction): string {
  switch (dto.outcome) {
    case "listingOk":
      return t("DeviceDetail_Motion_listingOk", { count: dto.files.length });
    case "listingEmpty":
      return t("DeviceDetail_Motion_listingEmpty");
    case "listingFailed":
      return t("DeviceDetail_Motion_listingFailed", { detail: deviceErrorDetail(dto.errorDetail) });
    default:
      return dto.statusMessage;
  }
}
