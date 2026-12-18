import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DetailMessageText } from "../DetailMessageText";
import { buildFileTree, findFileNode } from "./fileTreeModel";
import { FileTree } from "./FileTree";
import { FileEditor } from "./FileEditor";

/**
 * Shortcut buttons above the tree: each opens its file exactly as clicking its tree row does, even
 * while the folder is collapsed.
 */
const FAVORITES = [
  { path: "Setting/MT_ST.TXT", code: "MT_ST", labelKey: "DeviceDetail_Files_FavoriteMotorSetting" },
  { path: "Setting/MT_SC.TXT", code: "MT_SC", labelKey: "DeviceDetail_Files_FavoriteSchedule" },
] as const;

/**
 * Port of the Files tab (`DeviceDetailPage.xaml:842-924`): the listing on the left, the editor on
 * the right, and the verification dialog.
 *
 * The listing itself is loaded by the page when the device is selected, as
 * `LoadDeviceSnapshotAsync` does — the Overview tab's Data Points field reads it too — so this
 * component only ever asks for a refresh (`FilesRefreshButton`, beside the tab heading).
 */
export function FilesTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const files = useDeviceDetailStore((state) => state.files);
  const statusMessage = useDeviceDetailStore((state) => state.filesStatusMessage);
  const isListLoading = useDeviceDetailStore((state) => state.isListLoading);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const verificationResult = useDeviceDetailStore((state) => state.verificationResult);
  const isVerificationDialogOpen = useDeviceDetailStore((state) => state.isVerificationDialogOpen);
  const closeVerificationDialog = useDeviceDetailStore((state) => state.closeVerificationDialog);
  const selectFile = useDeviceDetailStore((state) => state.selectFile);

  const tree = useMemo(() => buildFileTree(files), [files]);
  const statusLink = troubleshootingForFileMessage(statusMessage?.key);
  const verifyLink = troubleshootingForFileMessage(verificationResult?.key);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[300px_1fr]">
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 shadow-surface">
        <div className="flex items-center gap-2">
          {FAVORITES.map((favorite) => {
            const node = findFileNode(tree, favorite.path);
            const missingReason = node ? null : t("DeviceDetail_Files_FavoriteMissing", { path: favorite.path });
            const label = t(favorite.labelKey);
            return (
              <Button
                key={favorite.path}
                variant="outline"
                size="sm"
                className="h-auto! flex-col py-1 leading-tight"
                aria-label={`${label} ${favorite.code}`}
                // Same refusal as the tree: the arriving listing would throw this pick away.
                disabled={!node || isListLoading}
                title={missingReason ?? undefined}
                onClick={() => {
                  if (node) void selectFile(deviceId, node);
                }}
              >
                <span>{label}</span>
                <span>{favorite.code}</span>
              </Button>
            );
          })}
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
