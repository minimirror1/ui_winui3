import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

/**
 * Port of the Files tab's editor column (`DeviceDetailPage.xaml:885-921`): the selected file's
 * name, the save-block warning, the content box, and Verify / Save to Device.
 *
 * **안전 로직 — 회귀 금지.** Save is disabled whenever `isFileSaveBlocked` is set, which covers
 * both a truncated read and a failed one. That is only the visible half: `device_save_file`
 * refuses anything without the token the intact read issued, so a bug here still cannot
 * overwrite the device's copy (see `commands/files.rs`).
 *
 * Line endings are not touched here. A `<textarea>`'s value is LF-normalized by the DOM, and the
 * device wants CRLF, so the conversion belongs at the IPC boundary where both Save and Verify
 * pass through it — `normalize_line_endings_for_device`.
 */
export function FileEditor({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const fileContent = useDeviceDetailStore((state) => state.fileContent);
  const isSaveBlocked = useDeviceDetailStore((state) => state.isFileSaveBlocked);
  const saveBlockWarning = useDeviceDetailStore((state) => state.fileSaveBlockWarning);
  const setFileContent = useDeviceDetailStore((state) => state.setFileContent);
  const saveFile = useDeviceDetailStore((state) => state.saveFile);
  const verifyFile = useDeviceDetailStore((state) => state.verifyFile);
  const saveBlockLink = troubleshootingForFileMessage(saveBlockWarning?.key);

  return (
    <div className="flex min-h-[400px] flex-col gap-3">
      <h3 className="text-base font-semibold">
        {selectedFile?.name ?? t("DeviceDetail_NoFileSelected")}
      </h3>

      {saveBlockWarning && (
        <div
          role="alert"
          className="flex gap-2 rounded-md border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] p-3 text-sm"
        >
          <AlertTriangle
            size={16}
            className="mt-0.5 shrink-0 text-[var(--conn-caution-fg)]"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium">{t("DeviceDetail_FileSaveBlocked")}</p>
            <p className="text-muted-foreground">{t(saveBlockWarning.key, saveBlockWarning.params)}</p>
            {saveBlockLink && <TroubleshootLink link={saveBlockLink} />}
          </div>
        </div>
      )}

      <textarea
        aria-label={t("DeviceDetail_FileContent")}
        value={fileContent}
        onChange={(event) => setFileContent(event.target.value)}
        disabled={!selectedFile}
        spellCheck={false}
        className="min-h-[260px] flex-1 resize-none rounded-md border border-input-border bg-background p-3 font-mono text-sm disabled:bg-muted disabled:text-muted-foreground"
      />

      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          disabled={!selectedFile}
          onClick={() => void verifyFile(deviceId)}
        >
          {t("DeviceDetail_Verify")}
        </Button>
        <Button disabled={!selectedFile || isSaveBlocked} onClick={() => void saveFile(deviceId)}>
          {t("DeviceDetail_SaveToDevice")}
        </Button>
      </div>
    </div>
  );
}
