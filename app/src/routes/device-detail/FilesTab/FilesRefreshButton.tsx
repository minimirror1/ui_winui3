import { useId } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConnectionStore } from "@/stores/connectionStore";
import { selectIsFileOperationRunning, useDeviceDetailStore } from "@/stores/deviceDetailStore";

/** The device file listing's 새로고침, shown beside the 「장치 파일」 heading. */
export function FilesRefreshButton({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const isListLoading = useDeviceDetailStore((state) => state.isListLoading);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const isFileOperationRunning = useDeviceDetailStore(selectIsFileOperationRunning);
  const connected = useConnectionStore((state) => state.status.connected);
  const fetchFiles = useDeviceDetailStore((state) => state.fetchFiles);
  // A refresh clears the open file, so it waits for a running load/save/verify; without a link
  // it could only fail. The reason is both the tooltip and the button's description.
  const refreshBlockedReason = !connected
    ? t("BackendError_NotConnected")
    : isListLoading || isFileLoading || isFileOperationRunning
      ? t("DeviceDetail_Files_RefreshBusy")
      : null;
  const refreshReasonId = useId();

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={refreshBlockedReason !== null}
        title={refreshBlockedReason ?? undefined}
        aria-describedby={refreshBlockedReason ? refreshReasonId : undefined}
        onClick={() => void fetchFiles(deviceId, true)}
        pending={isListLoading}
        icon={<RefreshCw size={14} aria-hidden="true" />}
      >
        {t("DeviceDetail_Refresh")}
      </Button>
      {refreshBlockedReason && (
        <span id={refreshReasonId} className="sr-only">
          {refreshBlockedReason}
        </span>
      )}
    </>
  );
}
