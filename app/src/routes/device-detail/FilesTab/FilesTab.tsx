import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useConnectionStore } from "@/stores/connectionStore";
import { selectIsFileOperationRunning, useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DetailMessageText } from "../DetailMessageText";
import { buildFileTree } from "./fileTreeModel";
import { FileTree } from "./FileTree";
import { FileEditor } from "./FileEditor";

/**
 * Port of the Files tab (`DeviceDetailPage.xaml:842-924`): the listing on the left, the editor on
 * the right, and the verification dialog.
 *
 * The listing itself is loaded by the page when the device is selected, as
 * `LoadDeviceSnapshotAsync` does — the Overview tab's Data Points field reads it too — so this
 * component only ever asks for a refresh.
 */
export function FilesTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const files = useDeviceDetailStore((state) => state.files);
  const statusMessage = useDeviceDetailStore((state) => state.filesStatusMessage);
  const isListLoading = useDeviceDetailStore((state) => state.isListLoading);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const isFileOperationRunning = useDeviceDetailStore(selectIsFileOperationRunning);
  const connected = useConnectionStore((state) => state.status.connected);
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const verificationResult = useDeviceDetailStore((state) => state.verificationResult);
  const isVerificationDialogOpen = useDeviceDetailStore((state) => state.isVerificationDialogOpen);
  const closeVerificationDialog = useDeviceDetailStore((state) => state.closeVerificationDialog);
  const fetchFiles = useDeviceDetailStore((state) => state.fetchFiles);
  const selectFile = useDeviceDetailStore((state) => state.selectFile);

  const tree = useMemo(() => buildFileTree(files), [files]);
  const statusLink = troubleshootingForFileMessage(statusMessage?.key);
  const verifyLink = troubleshootingForFileMessage(verificationResult?.key);
  // A refresh clears the open file, so it waits for a running load/save/verify; without a link
  // it could only fail. The reason is both the tooltip and the button's description.
  const refreshBlockedReason = !connected
    ? t("BackendError_NotConnected")
    : isListLoading || isFileLoading || isFileOperationRunning
      ? t("DeviceDetail_Files_RefreshBusy")
      : null;
  const refreshReasonId = useId();

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_1fr]">
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 shadow-surface">
        <div className="flex items-center justify-between gap-2">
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
          {(isListLoading || isFileLoading) && (
            <Loader2
              role="status"
              aria-label={t(isListLoading ? "DeviceDetail_FileListLoading" : "DeviceDetail_FileLoading")}
              size={16}
              className="animate-spin text-muted-foreground"
            />
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          <DetailMessageText message={statusMessage} />
          {statusLink && (
            <>
              {" "}
              <TroubleshootLink link={statusLink} />
            </>
          )}
        </p>

        <FileTree
          nodes={tree}
          selectedPath={selectedFile?.path ?? null}
          // The listing that is arriving replaces these rows and clears the selection, so a
          // file picked now would be read only to be thrown away.
          selectionDisabled={isListLoading}
          onSelect={(node) => void selectFile(deviceId, node)}
        />
      </div>

      <div className="rounded-lg border border-border bg-card p-4 shadow-surface">
        <FileEditor deviceId={deviceId} />
      </div>

      <Dialog open={isVerificationDialogOpen} onOpenChange={closeVerificationDialog}>
        <DialogHeader>
          <DialogTitle>{t("DeviceDetail_VerifyDialogTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm">
            <DetailMessageText message={verificationResult} />
            {verifyLink && (
              <>
                {" "}
                <TroubleshootLink link={verifyLink} />
              </>
            )}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={closeVerificationDialog}>{t("DeviceDetail_VerifyDialogOK")}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
