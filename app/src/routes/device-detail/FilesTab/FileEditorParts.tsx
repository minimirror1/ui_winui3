import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { FileCompareDialog, type SaveWarning } from "./FileCompareDialog";
import { FileToolbar } from "./FileToolbar";
import type { FileTools } from "./useFileTools";

/**
 * The editor's title row: the file name (with its folder muted after it), and Verify / Save to
 * Device at the right. A long name is cut with an ellipsis instead of wrapping or pushing the
 * buttons. Save never writes by itself: it opens the compare dialog (`onSave`), whose send button
 * does; `saved` flashes its check after a send went through.
 *
 * **안전 로직 — 회귀 금지.** Save is disabled whenever `isFileSaveBlocked` is set (see `FileEditor`),
 * and while there is no device copy to compare with. Verify waits for the read too: during it the
 * editor is empty, not the file.
 */
export function EditorHeader({ deviceId, onSave, saved }: { deviceId: number; onSave: () => void; saved: boolean }) {
  const { t } = useTranslation();
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const isSaveBlocked = useDeviceDetailStore((state) => state.isFileSaveBlocked);
  const hasOriginal = useDeviceDetailStore((state) => state.fileOriginalContent !== null);
  const verifyFile = useDeviceDetailStore((state) => state.verifyFile);
  const folder = selectedFile ? folderOf(selectedFile.path, selectedFile.name) : "";

  return (
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 flex-1 items-baseline gap-2" title={selectedFile?.path}>
        <h3 className="truncate text-base font-semibold">
          {selectedFile?.name ?? t("DeviceDetail_NoFileSelected")}
        </h3>
        {folder && <span className="min-w-0 shrink-[2] truncate font-mono text-xs text-muted-foreground">{folder}</span>}
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={!selectedFile || isFileLoading}
          onClick={() => void verifyFile(deviceId)}
        >
          {t("DeviceDetail_Verify")}
        </Button>
        <Button
          size="sm"
          disabled={!selectedFile || isFileLoading || isSaveBlocked || !hasOriginal}
          onClick={onSave}
          succeeded={saved}
          icon={saved ? null : undefined}
        >
          {t("DeviceDetail_SaveToDevice")}
        </Button>
      </div>
    </div>
  );
}

/** `Setting/MT_SC.TXT` → `Setting/`; a file at the root has none. */
function folderOf(path: string, name: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.endsWith(name) ? normalized.slice(0, normalized.length - name.length) : "";
}

/**
 * The frame every file editor draws in: the title row, the shared `FileToolbar`, the save-block
 * alert, then the editor's own body. Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z are handled on the whole frame,
 * so they still work after a toolbar button took the focus.
 *
 * It owns the save compare dialog (`FileCompareDialog`), the one confirmation every editor's Save
 * goes through. An editor only adds what is its own: the gutter labels (`getLineLabel`) and lines
 * the device may not read (`saveWarning`). The dialog exists only while the file is saveable and its
 * device copy is known, and closes if that stops being so (another file, a refresh).
 */
export function FileEditorFrame({
  deviceId,
  tools,
  getLineLabel,
  saveWarning,
  children,
}: {
  deviceId: number;
  tools: FileTools;
  getLineLabel?: (index: number) => string;
  saveWarning?: SaveWarning | null;
  children: ReactNode;
}) {
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const content = useDeviceDetailStore((state) => state.fileContent);
  const original = useDeviceDetailStore((state) => state.fileOriginalContent);
  const readAt = useDeviceDetailStore((state) => state.fileReadAt);
  const canSave = useDeviceDetailStore(
    (state) => !state.isFileLoading && !state.isFileSaveBlocked && state.fileSaveToken !== null,
  );
  const saveFile = useDeviceDetailStore((state) => state.saveFile);
  const [compareOpen, setCompareOpen] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const saved = useTransientSuccess(savedAt);
  const canCompare = selectedFile !== null && canSave && original !== null;

  useEffect(() => {
    if (!canCompare) setCompareOpen(false);
  }, [canCompare]);

  // The dialog is a sibling of the frame, not inside it: React events bubble through the portal, and
  // the frame's Ctrl+Z must not edit the text behind an open dialog.
  return (
    <>
      <div className="flex min-h-[400px] flex-col gap-3" onKeyDown={tools.onKeyDown}>
        <div className="flex flex-col gap-2">
          <EditorHeader deviceId={deviceId} onSave={() => canCompare && setCompareOpen(true)} saved={saved} />
          <FileToolbar tools={tools} />
        </div>
        <SaveBlockAlert />
        {children}
      </div>
      {canCompare && (
        <FileCompareDialog
          open={compareOpen}
          onOpenChange={setCompareOpen}
          deviceId={deviceId}
          fileName={selectedFile.name}
          original={original}
          content={content}
          readAt={readAt}
          getLineLabel={getLineLabel}
          saveWarning={saveWarning}
          onSend={() => saveFile(deviceId)}
          onSent={() => {
            setCompareOpen(false);
            setSavedAt(Date.now());
          }}
        />
      )}
    </>
  );
}

/** Why Save is off: a truncated or failed read. */
export function SaveBlockAlert() {
  const { t } = useTranslation();
  const saveBlockWarning = useDeviceDetailStore((state) => state.fileSaveBlockWarning);
  const saveBlockLink = troubleshootingForFileMessage(saveBlockWarning?.key);
  if (!saveBlockWarning) return null;

  return (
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
  );
}
