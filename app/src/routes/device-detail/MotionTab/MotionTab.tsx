import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { cn } from "@/lib/cn";
import { completedAtText, formatByteSize } from "@/lib/format";
import { deviceListMotionFiles } from "@/ipc/motionFiles";
import type { MotionFileDto } from "@/ipc/MotionFileDto";
import { troubleshootingForMotion, type MotionFailureCode } from "@/manual/troubleshootingLinks";
import { EMPTY_MOTION_RESULTS, useMotionTransferStore } from "@/stores/motionTransferStore";
import {
  formatBytesPerSecond,
  formatEta,
  transferBytesPerSecond,
  transferEtaSeconds,
  transferPercent,
} from "./transferProgress";
import { PushChoiceDialog } from "./PushChoiceDialog";
import { PushReliability } from "./PushReliability";
import { listingStatusText, pullResultText, pushResultText } from "./motionResultText";

/** A finished transfer the user can act on: the file and when, in words; the CRC wording muted beneath. */
function TransferSuccess({ headline, detail }: { headline: string; detail: string }) {
  return (
    <div role="status" className="flex items-start gap-1.5 text-sm text-[var(--conn-success-fg)]">
      <CircleCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div>
        <p className="font-medium">{headline}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

/**
 * Stage 2 of motion file transfer: the Motion tab. Direction 1 (device → ACC) lists
 * `Motion/`-folder files and pulls one via `device_pull_motion_file`, downloading it on a CRC32
 * match. Direction 2 (ACC → device) picks a host file and pushes it via
 * `device_push_motion_file`. When the device already
 * holds part of a file, the push comes back unsent and `PushChoiceDialog` asks how to go on.
 *
 * The transfer itself, its progress and its last result per device live in
 * `motionTransferStore`, so leaving this tab (or the device page) mid-transfer loses nothing:
 * coming back shows the panel + Cancel again, or the result that arrived meanwhile. The listing,
 * the selection and the picked file stay local.
 */
export function MotionTab({ deviceId }: { deviceId: number }) {
  const { t, i18n } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [files, setFiles] = useState<MotionFileDto[]>([]);
  const [listStatusMessage, setListStatusMessage] = useState("");
  /** Set when the listing on screen failed — the code its troubleshooting link resolves from. */
  const [listFailure, setListFailure] = useState<MotionFailureCode | null>(null);
  const [isListLoading, setIsListLoading] = useState(false);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");

  const active = useMotionTransferStore((state) => state.active);
  const results = useMotionTransferStore((state) => state.results[deviceId] ?? EMPTY_MOTION_RESULTS);
  const { pullResult, pullDone, pullError, pushResult, pushDone, pushError, listingVersion } =
    results;
  const pushPrompt = useMotionTransferStore((state) => state.pushPrompt);
  // The panel is this device's; another device's transfer only blocks starting a new one.
  const transfer = active?.deviceId === deviceId ? active : null;

  /** The store's `listingVersion` the listing on screen was loaded at. */
  const loadedListingVersionRef = useRef(listingVersion);

  async function loadFiles() {
    loadedListingVersionRef.current =
      useMotionTransferStore.getState().results[deviceId]?.listingVersion ?? 0;
    setIsListLoading(true);
    try {
      const listing = await deviceListMotionFiles(deviceId);
      setFiles(listing.files);
      setListStatusMessage(listingStatusText(listing, t));
      setListFailure(listing.success ? null : "listingFailed");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setListStatusMessage(t("DeviceDetail_Motion_listingError", { message }));
      setListFailure("listingError");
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

  // A push that stored a file (even one that finished while this tab was closed and reopened
  // mid-way) re-lists, so the new file shows up. A listing already loaded since then is skipped.
  useEffect(() => {
    if (listingVersion !== loadedListingVersionRef.current) {
      void loadFilesRef.current();
    }
  }, [listingVersion]);

  function handleReceive() {
    if (!selectedPath) {
      return;
    }
    const file = files.find((entry) => entry.path === selectedPath);
    if (!file) {
      return;
    }
    void useMotionTransferStore.getState().pull(deviceId, selectedPath, file.name, file.size);
  }

  function handlePickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!file) {
      return;
    }
    setPickedFile(file);
    setFileName(file.name);
    useMotionTransferStore.getState().clearPush(deviceId);
  }

  function handleSend() {
    if (!pickedFile) {
      return;
    }
    void useMotionTransferStore.getState().push(deviceId, pickedFile, fileName);
  }

  // Derived, not stored: every figure below is a function of the byte counts the last event
  // carried, so there is no second copy of the progress to drift out of step with it.
  const transferred = transfer?.latest.bytes ?? 0;
  const total = transfer?.totalBytes ?? null;
  const speed = transfer === null ? null : transferBytesPerSecond(transfer.start, transfer.latest);
  const eta = transferEtaSeconds(transferred, total, speed);
  // One transfer at a time, app-wide: the backend has one serial link, and the single panel can't
  // show two. Cancel is deliberately not gated.
  const busy = active !== null;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {pushPrompt?.deviceId === deviceId && (
        <PushChoiceDialog
          prompt={pushPrompt}
          onAnswer={(answer) => void useMotionTransferStore.getState().answerPush(answer)}
        />
      )}

      {active && !transfer && (
        <p className="text-sm text-muted-foreground lg:col-span-2">
          {t("DeviceDetail_MotionBusyElsewhere")}
        </p>
      )}

      {transfer && (
        <section
          aria-label={t("DeviceDetail_MotionTransferSection")}
          className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 lg:col-span-2"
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
            <Button variant="outline" onClick={() => void useMotionTransferStore.getState().cancel()}>
              {t("DeviceDetail_MotionTransferCancel")}
            </Button>
          </div>

          {/* The bar's own caption: the two numbers it is a ratio of, so the progress is
              checkable against real byte counts rather than taken on trust. */}
          <Progress
            value={transferPercent(transferred, total)}
            label={`${transferred.toLocaleString()} / ${transfer.totalBytes.toLocaleString()}`}
            showValue
          />

          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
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

      <section className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4 shadow-surface">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold">{t("DeviceDetail_MotionPullSection")}</h3>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => void loadFiles()}
            disabled={isListLoading}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {t("DeviceDetail_Refresh")}
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          {listStatusMessage}
          {listFailure && (
            <>
              {" "}
              <TroubleshootLink link={troubleshootingForMotion(listFailure, "listingError")} />
            </>
          )}
        </p>

        <ul className="space-y-0.5 overflow-auto text-sm">
          {files.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                aria-pressed={selectedPath === file.path}
                onClick={() => setSelectedPath(file.path)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left",
                  selectedPath === file.path
                    ? "bg-primary-subtle font-medium text-primary"
                    : "hover:bg-muted",
                )}
              >
                <span className="truncate">{file.name}</span>
                {/* Human-readable; the exact byte count stays on hover. */}
                <span
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                  title={file.size.toLocaleString()}
                >
                  {formatByteSize(file.size)}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <Button onClick={handleReceive} disabled={!selectedPath || busy}>
          {t("DeviceDetail_MotionReceive")}
        </Button>

        {pullError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {t(pullError.key, pullError.params)}{" "}
            <TroubleshootLink link={troubleshootingForMotion(pullError.key, "pullError")} />
          </p>
        )}

        {/* Three outcomes, not two: a cancel is neither the success line nor the red CRC alert,
            because the device did nothing wrong and there are no CRCs to compare. */}
        {pullResult?.cancelled ? (
          <p className="text-sm text-muted-foreground">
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
              <TroubleshootLink link={troubleshootingForMotion(pullResult.outcome, "pullError")} />
            </div>
          ))
        )}
      </section>

      <section className="flex flex-col gap-2 self-start rounded-lg border border-border bg-card p-4 shadow-surface">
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
              className="rounded-md border border-input-border bg-background px-2 py-1 text-sm"
            />

            <PushReliability fileSize={pickedFile.size} fileName={fileName} disabled={busy} />

            <Button onClick={handleSend} disabled={busy}>
              {t("DeviceDetail_MotionSend")}
            </Button>
          </>
        )}

        {pushError && (
          <p role="alert" className="text-sm text-[var(--conn-critical)]">
            {t(pushError.key, pushError.params)}{" "}
            <TroubleshootLink link={troubleshootingForMotion(pushError.key, "pushError")} />
          </p>
        )}

        {pushResult?.cancelled ? (
          <p className="text-sm text-muted-foreground">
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
              {pushResultText(pushResult, t)}{" "}
              <TroubleshootLink link={troubleshootingForMotion(pushResult.outcome, "pushError")} />
            </p>
          ))
        )}
      </section>
    </div>
  );
}
