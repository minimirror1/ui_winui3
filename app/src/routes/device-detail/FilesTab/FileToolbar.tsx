import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Copy, Download, Redo2, Undo2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import type { FileTools } from "./useFileTools";

const ICON = 14;

/**
 * ↶ / ↷ turn themselves off: the last undo (by click or by Ctrl+Z with focus on the button) empties
 * the history. A `disabled` button drops the focus to `<body>`, outside the frame's Ctrl+Z / Ctrl+Y
 * handler, so they use `aria-disabled` instead (like `Button`'s `pending`): focus stays, activation is
 * ignored (`useFileTools` checks `canUndo` / `canRedo`), and they look like the disabled ghost buttons.
 */
const HISTORY_OFF = "aria-disabled:pointer-events-none aria-disabled:text-muted-foreground";

/** Left/Right (and Home/End) walk the bar's focusable buttons (↶ ↷ stay focusable when off); Tab still visits each one. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key];
  if (step === undefined) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
  if (buttons.length === 0) return;
  event.preventDefault();
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = Number.isFinite(step) ? (at + step + buttons.length) % buttons.length : step < 0 ? 0 : buttons.length - 1;
  buttons[next]?.focus();
}

/**
 * The second row of every file editor: a light command bar under the title row with the edit
 * history (↶ ↷) and the PC / clipboard tools, the same for every file type. It stays visible with
 * everything off while no file is open or the file is still being read (`useFileTools` decides).
 * Writing to the device is not here — 검증 / 장치에 저장 stay in the title row.
 */
export function FileToolbar({ tools }: { tools: FileTools }) {
  const { t } = useTranslation();
  const copied = useTransientSuccess(tools.copyCount);
  const undoLabel = t("DeviceDetail_FileTools_Undo");
  const redoLabel = t("DeviceDetail_FileTools_Redo");

  return (
    <div
      role="toolbar"
      aria-label={t("DeviceDetail_FileTools_Label")}
      onKeyDown={moveFocus}
      className="flex min-w-0 items-center gap-3 rounded-md border border-border bg-canvas p-1"
    >
      <div
        role="group"
        aria-label={t("DeviceDetail_FileTools_HistoryGroup")}
        className="flex shrink-0 items-center rounded-md border border-border bg-card"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={undoLabel}
          title={`${undoLabel} (Ctrl+Z)`}
          aria-keyshortcuts="Control+Z"
          aria-disabled={!tools.canUndo || undefined}
          className={HISTORY_OFF}
          onClick={tools.undo}
        >
          <Undo2 size={ICON} aria-hidden="true" />
        </Button>
        <span aria-hidden="true" className="h-6 w-px bg-border" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={redoLabel}
          title={`${redoLabel} (Ctrl+Y)`}
          aria-keyshortcuts="Control+Y Control+Shift+Z"
          aria-disabled={!tools.canRedo || undefined}
          className={HISTORY_OFF}
          onClick={tools.redo}
        >
          <Redo2 size={ICON} aria-hidden="true" />
        </Button>
      </div>

      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />

      <div role="group" aria-label={t("DeviceDetail_FileTools_PcGroup")} className="flex min-w-0 items-center gap-1">
        <Button
          variant="ghost"
          size="xs"
          icon={<Download size={ICON} aria-hidden="true" />}
          title={t("DeviceDetail_FileTools_SaveToPcHint")}
          disabled={!tools.canSaveToPc}
          onClick={() => void tools.saveToPc()}
        >
          {t("DeviceDetail_FileTools_SaveToPc")}
        </Button>
        <input
          ref={tools.fileInput.ref}
          type="file"
          accept={tools.fileInput.accept}
          disabled={tools.fileInput.disabled}
          className="sr-only"
          tabIndex={-1}
          aria-label={t("DeviceDetail_FileTools_LoadFromPc")}
          onChange={tools.fileInput.onChange}
        />
        <Button
          variant="ghost"
          size="xs"
          icon={<Upload size={ICON} aria-hidden="true" />}
          title={t("DeviceDetail_FileTools_LoadFromPcHint")}
          disabled={!tools.canLoadFromPc}
          onClick={tools.openPcPicker}
        >
          {t("DeviceDetail_FileTools_LoadFromPc")}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          icon={<Copy size={ICON} aria-hidden="true" />}
          succeeded={copied}
          title={t("DeviceDetail_FileTools_CopyAllHint")}
          disabled={!tools.canCopy}
          onClick={() => void tools.copyAll()}
        >
          {t("DeviceDetail_FileTools_CopyAll")}
        </Button>
      </div>
    </div>
  );
}
