import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { troubleshootingForFileMessage } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { FileToolbar } from "./FileToolbar";
import type { FileTools } from "./useFileTools";

/**
 * The editor's title row: the file name (with its folder muted after it), and Verify / Save to
 * Device at the right. A long name is cut with an ellipsis instead of wrapping or pushing the
 * buttons. `onSave` replaces Save's default (save at once) for an editor that asks first.
 *
 * **안전 로직 — 회귀 금지.** Save is disabled whenever `isFileSaveBlocked` is set (see `FileEditor`).
 * Verify waits for the read too: during it the editor is empty, not the file.
 */
export function EditorHeader({ deviceId, onSave }: { deviceId: number; onSave?: () => void }) {
  const { t } = useTranslation();
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const isSaveBlocked = useDeviceDetailStore((state) => state.isFileSaveBlocked);
  const saveFile = useDeviceDetailStore((state) => state.saveFile);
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
          disabled={!selectedFile || isFileLoading || isSaveBlocked}
          onClick={onSave ?? (() => void saveFile(deviceId))}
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
 */
export function FileEditorFrame({
  deviceId,
  tools,
  onSave,
  children,
}: {
  deviceId: number;
  tools: FileTools;
  onSave?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-[400px] flex-col gap-3" onKeyDown={tools.onKeyDown}>
      <div className="flex flex-col gap-2">
        <EditorHeader deviceId={deviceId} onSave={onSave} />
        <FileToolbar tools={tools} />
      </div>
      <SaveBlockAlert />
      {children}
    </div>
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
