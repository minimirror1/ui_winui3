import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  deviceListMotionFiles,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";

/** `docs/motion-file-transfer.md` §2: `MAX_MOTION_FILE_BYTES`. Checked here too so an oversized
 * pick never reaches `devicePushMotionFile`. */
const MAX_MOTION_FILE_BYTES = 10 * 1024 * 1024;

/** `docs/motion-file-transfer.md` §3.3's `Motion/<name>` rules, the subset the UI pre-flights. */
function isValidPushName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    return false;
  }
  if (trimmed === "..") {
    return false;
  }
  return true;
}

/** Saves pulled bytes to the host — no `plugin-fs`/`dialog:allow-open` capability exists, so a
 * Blob + temporary `<a download>` is the fallback. */
function downloadMotionFile(name: string, bytes: number[]) {
  const blob = new Blob([new Uint8Array(bytes)]);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Stage 2 of motion file transfer: the Motion tab. Direction 1 (device → ACC) lists
 * `Motion/`-folder files and pulls one via `device_pull_motion_file`, downloading it on a CRC32
 * match. Direction 2 (ACC → device) picks a host file and pushes it via
 * `device_push_motion_file`. Both use the existing `0x24`-`0x28` commands untouched; state is
 * local to this component, not `deviceDetailStore`.
 */
export function MotionTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<MotionFileDto[]>([]);
  const [listStatusMessage, setListStatusMessage] = useState("");
  const [isListLoading, setIsListLoading] = useState(false);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [isPulling, setIsPulling] = useState(false);
  const [pullResult, setPullResult] = useState<MotionPullDto | null>(null);
  const [pullError, setPullError] = useState("");

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [isPushing, setIsPushing] = useState(false);
  const [pushResult, setPushResult] = useState<MotionPushDto | null>(null);
  const [pushError, setPushError] = useState("");

  async function loadFiles() {
    setIsListLoading(true);
    try {
      const listing = await deviceListMotionFiles(deviceId);
      setFiles(listing.files);
      setListStatusMessage(listing.statusMessage);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setListStatusMessage(`Failed to load motion files: ${message}`);
    } finally {
      setIsListLoading(false);
    }
  }

  // Direction 1 loads on its own, the same way the Files tab always arrives populated — this
  // tab is mounted only while open (`DeviceDetailPage.tsx`), so a mount effect is the
  // equivalent of the page-level `fetchFiles` that tab relies on. The refresh button stays as
  // the manual re-trigger.
  useEffect(() => {
    void loadFiles();
  }, [deviceId]);

  async function handleReceive() {
    if (!selectedPath) {
      return;
    }
    const file = files.find((entry) => entry.path === selectedPath);
    if (!file) {
      return;
    }

    setIsPulling(true);
    setPullResult(null);
    setPullError("");
    try {
      const result = await devicePullMotionFile(deviceId, selectedPath);
      setPullResult(result);
      if (result.crcMatches) {
        downloadMotionFile(file.name, result.bytes);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPullError(`Failed to pull motion file: ${message}`);
    } finally {
      setIsPulling(false);
    }
  }

  function handlePickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file) {
      return;
    }
    setPickedFile(file);
    setFileName(file.name);
    setPushResult(null);
    setPushError("");
  }

  async function handleSend() {
    if (!pickedFile) {
      return;
    }
    setPushError("");
    setPushResult(null);

    const trimmedName = fileName.trim();

    if (pickedFile.size > MAX_MOTION_FILE_BYTES) {
      setPushError(t("DeviceDetail_MotionSizeTooLarge"));
      return;
    }
    if (!isValidPushName(trimmedName)) {
      setPushError(t("DeviceDetail_MotionInvalidName"));
      return;
    }

    setIsPushing(true);
    try {
      const buffer = await pickedFile.arrayBuffer();
      const bytes = Array.from(new Uint8Array(buffer));
      const result = await devicePushMotionFile(deviceId, `Motion/${trimmedName}`, bytes);
      setPushResult(result);
      if (result.matched) {
        await loadFiles();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPushError(`Failed to push motion file: ${message}`);
    } finally {
      setIsPushing(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <section className="flex flex-col gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
        <h3 className="text-base font-semibold">{t("DeviceDetail_MotionPullSection")}</h3>

        <Button variant="ghost" onClick={() => void loadFiles()} disabled={isListLoading}>
          {t("DeviceDetail_Refresh")}
        </Button>

        <p className="text-xs text-[hsl(var(--muted-foreground))]">{listStatusMessage}</p>

        <ul className="overflow-auto text-sm">
          {files.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                aria-pressed={selectedPath === file.path}
                onClick={() => setSelectedPath(file.path)}
                className={cn(
                  "flex w-full items-center justify-between rounded px-2 py-1 text-left",
                  selectedPath === file.path
                    ? "bg-[hsl(var(--muted))] font-medium"
                    : "hover:bg-[hsl(var(--muted))]",
                )}
              >
                <span className="truncate">{file.name}</span>
                <span className="text-xs text-[hsl(var(--muted-foreground))]">{file.size}</span>
              </button>
            </li>
          ))}
        </ul>

        <Button onClick={() => void handleReceive()} disabled={!selectedPath || isPulling}>
          {t("DeviceDetail_MotionReceive")}
        </Button>

        {pullError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {pullError}
          </p>
        )}

        {pullResult &&
          (pullResult.crcMatches ? (
            <p className="text-sm">{pullResult.statusMessage}</p>
          ) : (
            <div role="alert" className="text-sm text-[var(--conn-critical)]">
              <p>{pullResult.statusMessage}</p>
              <p>
                host: 0x{pullResult.hostCrc32.toString(16)} / device: 0x
                {pullResult.deviceCrc32.toString(16)}
              </p>
            </div>
          ))}
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3">
        <h3 className="text-base font-semibold">{t("DeviceDetail_MotionPushSection")}</h3>

        <input
          ref={fileInputRef}
          type="file"
          className="sr-only"
          aria-label={t("DeviceDetail_MotionPick")}
          onChange={handlePickFile}
        />
        <Button variant="outline" onClick={() => fileInputRef.current?.click()}>
          {t("DeviceDetail_MotionPick")}
        </Button>

        {pickedFile && (
          <>
            <label htmlFor="motion-push-filename" className="text-sm">
              {t("DeviceDetail_MotionFileName")}
            </label>
            <input
              id="motion-push-filename"
              type="text"
              value={fileName}
              onChange={(event) => setFileName(event.target.value)}
              className="rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 py-1 text-sm"
            />

            <Button onClick={() => void handleSend()} disabled={isPushing}>
              {t("DeviceDetail_MotionSend")}
            </Button>
          </>
        )}

        {pushError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {pushError}
          </p>
        )}

        {pushResult &&
          (pushResult.matched ? (
            <p className="text-sm">{pushResult.statusMessage}</p>
          ) : (
            <p role="alert" className="text-sm text-[var(--conn-critical)]">
              {pushResult.statusMessage}
            </p>
          ))}
      </section>
    </div>
  );
}
