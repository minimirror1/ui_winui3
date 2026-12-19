import { useTranslation } from "react-i18next";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { EditorHeader, SaveBlockAlert } from "./FileEditorParts";
import { isMtStPath } from "./mtSt";
import { MtStEditor } from "./MtStEditor";
import { isMtScPath } from "./mtSc";
import { MtScEditor } from "./MtScEditor";

/**
 * Port of the Files tab's editor column (`DeviceDetailPage.xaml:885-921`): the selected file's
 * name with Verify / Save to Device beside it, the save-block warning, and the content box.
 * `Setting/MT_ST.TXT` and `Setting/MT_SC.TXT` get their own editors (`MtStEditor`, `MtScEditor`).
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
  const setFileContent = useDeviceDetailStore((state) => state.setFileContent);

  if (selectedFile && isMtStPath(selectedFile.path)) {
    return <MtStEditor deviceId={deviceId} />;
  }
  if (selectedFile && isMtScPath(selectedFile.path)) {
    return <MtScEditor deviceId={deviceId} />;
  }

  return (
    <div className="flex min-h-[400px] flex-col gap-3">
      <EditorHeader deviceId={deviceId} />
      <SaveBlockAlert />
      <textarea
        aria-label={t("DeviceDetail_FileContent")}
        value={fileContent}
        onChange={(event) => setFileContent(event.target.value)}
        disabled={!selectedFile}
        spellCheck={false}
        className="min-h-[260px] flex-1 resize-none rounded-md border border-input-border bg-background p-3 font-mono text-sm disabled:bg-muted disabled:text-muted-foreground"
      />
    </div>
  );
}
