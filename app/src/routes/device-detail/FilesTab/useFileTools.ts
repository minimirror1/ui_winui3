import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { trafficExportLog } from "@/ipc/diagnostics";
import { announce } from "@/shell/announcer";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { READ_FAILURE_WARNING } from "./fileOutcomeText";
import { toLf } from "./mtSt";
import { useEditHistory } from "./useEditHistory";

const notify = (message: string, variant: "success" | "error") =>
  useToastStore.getState().show(message, { variant });

/** Text types the PC picker offers, plus the open file's own extension. */
const ACCEPTED_TEXT = [".txt", ".csv", ".ini", "text/*"];

function extensionOf(name: string): string | null {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : null;
}

export type FileTools = ReturnType<typeof useFileTools>;

/**
 * The tools every file editor shares (`FileToolbar` draws them): one undo history over the store's
 * `fileContent`, PC save/load and copy-all, plus which of them the file's state allows.
 *
 * `onReplace(before, after)` runs after undo / redo / a PC load replaced the text, so an editor
 * can put its caret where the text changed; the plain editor passes nothing.
 *
 * State policy: nothing acts while no file is open or while it is being read (the buffer is
 * empty then, and the arriving read would overwrite a load). A failed read leaves no real buffer,
 * so PC save and copy stay off; loading from the PC stays on (then 검증 compares it with the
 * device). Copy is off for an empty buffer.
 */
export function useFileTools({ onReplace }: { onReplace?: (before: string, after: string) => void } = {}) {
  const { t } = useTranslation();
  const content = useDeviceDetailStore((state) => state.fileContent);
  const selectedFile = useDeviceDetailStore((state) => state.selectedFile);
  const isFileLoading = useDeviceDetailStore((state) => state.isFileLoading);
  const warningKey = useDeviceDetailStore((state) => state.fileSaveBlockWarning?.key);
  const setFileContent = useDeviceDetailStore((state) => state.setFileContent);
  const path = selectedFile?.path ?? "";
  const history = useEditHistory(content, path, setFileContent);

  const fileInputRef = useRef<HTMLInputElement>(null);
  /** Bumped per successful copy — `useTransientSuccess` flashes the check on each new value. */
  const [copyCount, setCopyCount] = useState<number | null>(null);

  const ready = selectedFile !== null && !isFileLoading;
  const readFailed = warningKey === READ_FAILURE_WARNING.key;
  const canUndo = ready && history.canUndo;
  const canRedo = ready && history.canRedo;
  const canSaveToPc = ready && !readFailed;
  const canLoadFromPc = ready;
  const canCopy = ready && !readFailed && content !== "";

  const undo = () => {
    if (!canUndo) return;
    const before = content;
    const after = history.undo();
    if (after !== null) onReplace?.(before, after);
  };
  const redo = () => {
    if (!canRedo) return;
    const before = content;
    const after = history.redo();
    if (after !== null) onReplace?.(before, after);
  };

  /** Ctrl+Z undoes, Ctrl+Y / Ctrl+Shift+Z redo; the browser's own undo never runs. IME composition passes. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
    } else if (key === "y" || (key === "z" && event.shiftKey)) {
      event.preventDefault();
      redo();
    }
  };

  const saveToPc = async () => {
    if (!canSaveToPc || !selectedFile) return;
    const extension = extensionOf(selectedFile.name);
    const extensions = extension ? [...new Set([extension.toUpperCase(), extension.toLowerCase()])] : ["txt", "TXT"];
    let target: string | null;
    try {
      target = await save({
        defaultPath: selectedFile.name,
        filters: [{ name: extension ? extension.toUpperCase() : "Text", extensions }],
      });
    } catch {
      notify(t("DeviceDetail_FileTools_SaveToPcFailed"), "error");
      return;
    }
    if (target === null) return;
    try {
      // The device's own line endings: this is the file a device would hold.
      await trafficExportLog(target, toLf(content).replace(/\n/g, "\r\n"));
      notify(t("DeviceDetail_FileTools_SavedToPc", { path: target }), "success");
    } catch {
      notify(t("DeviceDetail_FileTools_SaveToPcFailed"), "error");
    }
  };

  const openPcPicker = () => {
    if (canLoadFromPc) fileInputRef.current?.click();
  };

  const loadFromPc = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so picking the same file again still fires `change`.
    event.target.value = "";
    if (!file || !canLoadFromPc) return;
    try {
      // LF like the textarea shows it; the backend writes CRLF on Save to the device.
      const text = toLf(await file.text());
      // Another file was opened (or this one re-read) while the PC file was read: drop it.
      const now = useDeviceDetailStore.getState();
      if (now.isFileLoading || now.selectedFile?.path !== path || now.fileContent !== content) return;
      history.commit(text, "load");
      onReplace?.(content, text);
      notify(t("DeviceDetail_FileTools_LoadedFromPc", { name: file.name }), "success");
    } catch {
      notify(t("DeviceDetail_FileTools_LoadFromPcFailed"), "error");
    }
  };

  /** Success shows as a check on the button (`copyCount`) and is spoken once; only a failure toasts. */
  const copyAll = async () => {
    if (!canCopy) return;
    try {
      await writeText(toLf(content));
      setCopyCount((count) => (count ?? 0) + 1);
      announce(t("DeviceDetail_FileTools_CopiedAll"));
    } catch {
      notify(t("DeviceDetail_FileTools_CopyAllFailed"), "error");
    }
  };

  const extension = selectedFile ? extensionOf(selectedFile.name) : null;
  const accept = [...new Set([...ACCEPTED_TEXT, ...(extension ? [`.${extension.toLowerCase()}`] : [])])].join(",");

  return {
    commit: history.commit,
    undo,
    redo,
    onKeyDown,
    saveToPc,
    openPcPicker,
    copyAll,
    copyCount,
    canUndo,
    canRedo,
    canSaveToPc,
    canLoadFromPc,
    canCopy,
    fileInput: {
      ref: fileInputRef,
      accept,
      disabled: !canLoadFromPc,
      onChange: (event: ChangeEvent<HTMLInputElement>) => void loadFromPc(event),
    },
  };
}
