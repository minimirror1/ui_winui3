import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { deviceOverrideLines } from "@/stores/operatingHours/overrideMerge";
import { FileEditorFrame } from "./FileEditorParts";
import { isMtStPath } from "./mtSt";
import { MtStEditor } from "./MtStEditor";
import { isMtScPath } from "./mtSc";
import { MtScEditor } from "./MtScEditor";
import { useFileTools } from "./useFileTools";

/**
 * Port of the Files tab's editor column (`DeviceDetailPage.xaml:885-921`): the selected file's
 * name with Verify / Save to Device beside it, the shared file toolbar, the save-block warning, and
 * the content box (all drawn by `FileEditorFrame`).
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
  const path = useDeviceDetailStore((state) => state.selectedFile?.path);

  if (path && isMtStPath(path)) {
    return <MtStEditor deviceId={deviceId} />;
  }
  if (path && isMtScPath(path)) {
    return (
      <>
        <MtScOverrideNote deviceId={deviceId} />
        <MtScEditor deviceId={deviceId} />
      </>
    );
  }
  return <PlainFileEditor deviceId={deviceId} />;
}

/** A device under a date override: what is saved here goes back to the override at the next re-check. */
function MtScOverrideNote({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const overridden = useDateOverrideStore((state) => deviceOverrideLines(state.snapshot, deviceId).length > 0);
  if (!overridden) return null;
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-md border-l-2 border-[var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm"
    >
      <TriangleAlert size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-[var(--conn-caution-fg)]" />
      {t("DateOverride_Toast_ExternalMtScWrite")}
    </p>
  );
}

/**
 * Any other file: one text box. Typing goes through the shared history (`useFileTools`) like the
 * MT editors, and the frame takes Ctrl+Z / Ctrl+Y from the browser so its own undo does not fight it.
 */
function PlainFileEditor({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const fileContent = useDeviceDetailStore((state) => state.fileContent);
  const tools = useFileTools();

  return (
    <FileEditorFrame deviceId={deviceId} tools={tools}>
      <textarea
        aria-label={t("DeviceDetail_FileContent")}
        value={fileContent}
        onChange={(event) => tools.commit(event.target.value, "type")}
        disabled={!selectedFile || isFileLoading}
        spellCheck={false}
        className="min-h-[260px] flex-1 resize-none rounded-md border border-input-border bg-background p-3 font-mono text-sm disabled:bg-muted disabled:text-muted-foreground"
      />
    </FileEditorFrame>
  );
}
