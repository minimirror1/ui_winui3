import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { useTranslation } from "react-i18next";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { completedAtText } from "@/lib/format";
import { MOTION_TRANSFER_PROGRESS_EVENT } from "@/ipc/events";
import {
  deviceCancelMotionTransfer,
  deviceListMotionFiles,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import {
  formatBytesPerSecond,
  formatEta,
  transferBytesPerSecond,
  transferEtaSeconds,
  transferPercent,
  type TransferSample,
} from "./transferProgress";
import { listingStatusText, pullResultText, pushResultText } from "./motionResultText";

/** `docs/motion-file-transfer.md` §2: `MAX_MOTION_FILE_BYTES`. Checked here too so an oversized
 * pick never reaches `devicePushMotionFile`. */
const MAX_MOTION_FILE_BYTES = 2 * 1024 * 1024;

/** `docs/motion-file-transfer.md` §3.3's `Motion/<name>` rules, the subset the UI pre-flights. */
function isValidPushName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    return false;
  }
  if (trimmed === "." || trimmed === "..") {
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

/** A finished transfer the user can act on: the file and when, in words; the CRC wording muted beneath. */
function TransferSuccess({ headline, detail }: { headline: string; detail: string }) {
  return (
    <div role="status" className="flex items-start gap-1.5 text-sm text-[var(--conn-success-fg)]">
      <CircleCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div>
        <p className="font-medium">{headline}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{detail}</p>
      </div>
    </div>
  );
}

/** Which file a successful result was for and when it came back (`Date.now()`). */
interface TransferDone {
  name: string;
  at: number;
}

/**
 * What the tab knows about the transfer in flight. Built when a transfer starts and advanced by
 * each `motion://transfer-progress` event; `null` whenever nothing is running.
 *
 * `start` is kept alongside `latest` because speed and ETA are measured between the two — the
 * panel never derives progress from elapsed time on its own.
 */
interface TransferState {
  /** `"pull"` labels the panel "Receiving", `"push"` labels it "Sending". */
  direction: "pull" | "push";
  name: string;
  start: TransferSample;
  latest: TransferSample;
  /**
   * The denominator. A push knows it from the picked file; a pull starts with the size
   * `device_list_motion_files` reported for the selected row and replaces it with the real
   * total once the end-of-file chunk arrives (`0x24` states no file length before then). Both
   * are device- or host-reported byte counts, so the tab always has one — the event's own
   * `totalBytes` being `null` before EOF just means "keep the one you have".
   */
  totalBytes: number;
  /** Command retransmissions in **this** transfer, straight from the event. Resets with it. */
  retries: number;
}

/**
 * Stage 2 of motion file transfer: the Motion tab. Direction 1 (device → ACC) lists
 * `Motion/`-folder files and pulls one via `device_pull_motion_file`, downloading it on a CRC32
 * match. Direction 2 (ACC → device) picks a host file and pushes it via
 * `device_push_motion_file`. Both use the existing `0x24`-`0x28` commands untouched; state is
 * local to this component, not `deviceDetailStore`.
 */
export function MotionTab({ deviceId }: { deviceId: number }) {
  const { t, i18n } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<MotionFileDto[]>([]);
  const [listStatusMessage, setListStatusMessage] = useState("");
  const [isListLoading, setIsListLoading] = useState(false);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pullResult, setPullResult] = useState<MotionPullDto | null>(null);
  const [pullDone, setPullDone] = useState<TransferDone | null>(null);
  const [pullError, setPullError] = useState("");

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [pushResult, setPushResult] = useState<MotionPushDto | null>(null);
  const [pushDone, setPushDone] = useState<TransferDone | null>(null);
  const [pushError, setPushError] = useState("");

  const [transfer, setTransfer] = useState<TransferState | null>(null);

  async function loadFiles() {
    setIsListLoading(true);
    try {
      const listing = await deviceListMotionFiles(deviceId);
      setFiles(listing.files);
      setListStatusMessage(listingStatusText(listing, t));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setListStatusMessage(t("DeviceDetail_Motion_listingError", { message }));
    } finally {
      setIsListLoading(false);
    }
  }

  // Direction 1 loads on its own, the same way the Files tab always arrives populated — this
  // tab is mounted only while open (`DeviceDetailPage.tsx`), so a mount effect is the
  // equivalent of the page-level `fetchFiles` that tab relies on. The refresh button stays as
  // the manual re-trigger. Reached through a ref so only a device change re-runs it — a language
  // change (new `t`) must not re-list the device.
  const loadFilesRef = useRef(loadFiles);
  useLayoutEffect(() => {
    loadFilesRef.current = loadFiles;
  });
  useEffect(() => {
    void loadFilesRef.current();
  }, [deviceId]);

  // The progress stream. Each event carries this transfer's real transferred byte count, so the
  // bar, the speed and the ETA all advance only when the wire actually moved something.
  // `setTransfer(previous => ...)` keeps `null` as `null`: an event for a transfer this tab did
  // not start has no panel to update, and inventing one would show a bar with no cancel context.
  useEffect(() => {
    const unlisten = listen<MotionTransferProgressPayload>(
      MOTION_TRANSFER_PROGRESS_EVENT,
      (event) => {
        const payload = event.payload;
        if (payload.deviceId !== deviceId) {
          return;
        }
        setTransfer((previous) =>
          previous === null
            ? null
            : {
                ...previous,
                latest: { bytes: payload.transferredBytes, atMs: Date.now() },
                // A pull's real total only arrives with the end-of-file chunk; until then the
                // listing size stays in place rather than being overwritten with null.
                totalBytes: payload.totalBytes ?? previous.totalBytes,
                retries: payload.retries,
              },
        );
      },
    ).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, [deviceId]);

  /**
   * Opens the transfer panel for a transfer that is about to start. Both counters begin at zero
   * here, which is what makes the retry count on screen this transfer's and not the last one's.
   */
  function beginTransfer(direction: "pull" | "push", name: string, totalBytes: number) {
    const atMs = Date.now();
    setTransfer({
      direction,
      name,
      start: { bytes: 0, atMs },
      latest: { bytes: 0, atMs },
      totalBytes,
      retries: 0,
    });
  }

  /**
   * Cancel. Reachable for as long as the panel is up, and safe to press at any moment in that
   * window: if the transfer finished between the last progress event and the click, the command
   * answers "nothing in progress" instead of failing. The outcome is reported by the transfer
   * itself (`cancelled: true`, never `success`), so there is nothing to render from here — and
   * an IPC rejection is swallowed deliberately rather than stacking a second error on top of
   * the one the transfer is already about to report.
   */
  async function handleCancel() {
    try {
      await deviceCancelMotionTransfer();
    } catch {
      // Intentionally ignored — see above.
    }
  }

  async function handleReceive() {
    if (!selectedPath) {
      return;
    }
    const file = files.find((entry) => entry.path === selectedPath);
    if (!file) {
      return;
    }

    setPullResult(null);
    setPullError("");
    // The listing's size is the only total available until the end-of-file chunk arrives.
    beginTransfer("pull", file.name, file.size);
    try {
      const result = await devicePullMotionFile(deviceId, selectedPath);
      setPullResult(result);
      setPullDone({ name: file.name, at: Date.now() });
      // `crcMatches` is false on a cancel as well as on a mismatch, so a cancelled pull never
      // writes a half-assembled file to disk.
      if (result.crcMatches) {
        downloadMotionFile(file.name, result.bytes);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPullError(t("DeviceDetail_Motion_pullError", { message }));
    } finally {
      setTransfer(null);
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

    beginTransfer("push", trimmedName, pickedFile.size);
    try {
      const buffer = await pickedFile.arrayBuffer();
      const bytes = Array.from(new Uint8Array(buffer));
      const result = await devicePushMotionFile(deviceId, `Motion/${trimmedName}`, bytes);
      setPushResult(result);
      setPushDone({ name: trimmedName, at: Date.now() });
      if (result.matched) {
        await loadFiles();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPushError(t("DeviceDetail_Motion_pushError", { message }));
    } finally {
      setTransfer(null);
    }
  }

  // Derived, not stored: every figure below is a function of the byte counts the last event
  // carried, so there is no second copy of the progress to drift out of step with it.
  const transferred = transfer?.latest.bytes ?? 0;
  const total = transfer?.totalBytes ?? null;
  const speed = transfer === null ? null : transferBytesPerSecond(transfer.start, transfer.latest);
  const eta = transferEtaSeconds(transferred, total, speed);
  // One transfer at a time: the single panel can't show two, and whichever finished first would
  // clear it (`setTransfer(null)`) out from under the other. Cancel is deliberately not gated.
  const busy = transfer !== null;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {transfer && (
        <section
          aria-label={t("DeviceDetail_MotionTransferSection")}
          className="flex flex-col gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-3 lg:col-span-2"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold">
              {transfer.direction === "pull"
                ? t("DeviceDetail_MotionTransferReceiving")
                : t("DeviceDetail_MotionTransferSending")}
              {" — "}
              {transfer.name}
            </h3>
            {/* Reachable for as long as the panel is up, which is exactly as long as a transfer
                is in flight. Never disabled: pressing it late is a no-op, not an error. */}
            <Button variant="outline" onClick={() => void handleCancel()}>
              {t("DeviceDetail_MotionTransferCancel")}
            </Button>
          </div>

          <Progress value={transferPercent(transferred, total)} />

          {/* The bar's own caption: the two numbers it is a ratio of, so the progress is
              checkable against real byte counts rather than taken on trust. */}
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            {transferred.toLocaleString()} / {transfer.totalBytes.toLocaleString()}
          </p>

          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-[hsl(var(--muted-foreground))]">
            <div className="flex gap-1">
              <dt>{t("DeviceDetail_MotionTransferSpeed")}</dt>
              <dd>{formatBytesPerSecond(speed)}</dd>
            </div>
            <div className="flex gap-1">
              <dt>{t("DeviceDetail_MotionTransferEta")}</dt>
              <dd>{formatEta(eta)}</dd>
            </div>
            <div className="flex gap-1">
              <dt>{t("DeviceDetail_MotionTransferRetries")}</dt>
              <dd>{transfer.retries}</dd>
            </div>
          </dl>
        </section>
      )}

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

        <Button onClick={() => void handleReceive()} disabled={!selectedPath || busy}>
          {t("DeviceDetail_MotionReceive")}
        </Button>

        {pullError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {pullError}
          </p>
        )}

        {/* Three outcomes, not two: a cancel is neither the success line nor the red CRC alert,
            because the device did nothing wrong and there are no CRCs to compare. */}
        {pullResult?.cancelled ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {pullResultText(pullResult, t)}
          </p>
        ) : (
          pullResult &&
          (pullResult.crcMatches ? (
            <TransferSuccess
              headline={t("DeviceDetail_Motion_pullDone", {
                name: pullDone?.name ?? "",
                time: pullDone ? completedAtText(pullDone.at, i18n.language) : "",
              })}
              detail={pullResultText(pullResult, t)}
            />
          ) : (
            <div role="alert" className="text-sm text-[var(--conn-critical)]">
              <p>{pullResultText(pullResult, t)}</p>
              <p>
                host: 0x{pullResult.hostCrc32.toString(16)} / device: 0x
                {pullResult.deviceCrc32.toString(16)}
              </p>
            </div>
          ))
        )}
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

            <Button onClick={() => void handleSend()} disabled={busy}>
              {t("DeviceDetail_MotionSend")}
            </Button>
          </>
        )}

        {pushError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {pushError}
          </p>
        )}

        {pushResult?.cancelled ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {pushResultText(pushResult, t)}
          </p>
        ) : (
          pushResult &&
          (pushResult.matched ? (
            // Both "stored, CRC matched" and "reply lost, device confirmed it" land here — the
            // detail line keeps which one it was.
            <TransferSuccess
              headline={t("DeviceDetail_Motion_pushDone", {
                name: pushDone?.name ?? "",
                time: pushDone ? completedAtText(pushDone.at, i18n.language) : "",
              })}
              detail={pushResultText(pushResult, t)}
            />
          ) : (
            <p role="alert" className="text-sm text-[var(--conn-critical)]">
              {pushResultText(pushResult, t)}
            </p>
          ))
        )}
      </section>
    </div>
  );
}
