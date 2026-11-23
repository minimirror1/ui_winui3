import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "./invoke";
import { UPDATER_CHECK_PROGRESS_EVENT, UPDATER_PROGRESS_EVENT, UPDATER_STATUS_EVENT } from "./events";

/**
 * Self-updater surface. WinUI had no updater at all (`GenerateAppInstallerFile=false`,
 * `HoursBetweenUpdateChecks=0` — `docs/architecture.md` §8.1), so this is new surface rather than
 * a port. The updater itself lives in Rust (`crates/acc-update`, driven from `src-tauri`); the UI
 * only reads its status and asks it to check or install.
 *
 * The types below mirror `crates/acc-update/src/status.rs` (camelCase JSON). They are written by
 * hand rather than generated with ts-rs because that crate is deliberately Tauri-free;
 * `tests/fixtures/updater-status.golden.json` is the contract — `tests/status_contract.rs` proves
 * Rust produces it and `updater.test.ts` proves these types have exactly its keys.
 */

export type UpdateState =
  | "notConfigured"
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "installing"
  | "error";

/** Where an update attempt failed (`ErrorStage`): the fetch stages, then what follows them. */
export type UpdateErrorStage =
  | "dns"
  | "tcp"
  | "tls"
  | "http"
  | "manifest"
  | "signature"
  | "download"
  | "install"
  | "config";

/** Why the updater is off (`NotConfiguredReason`). */
export type NotConfiguredReason = "emptyPubkey" | "invalidPubkey" | "noEndpoints";

/** Why this launch is in safe mode (`SafeModeReason`). */
export type SafeModeReason = "cliFlag" | "envVar" | "crashLoop";

/** What a ready install is waiting out before it restarts the app (`BusyReason`). */
export type BusyReason = "motionTransfer" | "relayUnlock";

export type AvailableKind = "update" | "rollback";

export interface UpdateError {
  /** The endpoint (or download URL) involved, when there was one. */
  endpoint: string | null;
  stage: UpdateErrorStage;
  detail: string;
  elapsedMs: number;
}

export interface AvailableUpdate {
  version: string;
  notes: string | null;
  /** Installs without asking: below the minimum version, `force`, a kill switch, a crash-loop fix. */
  force: boolean;
  kind: AvailableKind;
  /** ISO 8601. */
  pubDate: string | null;
}

export interface DownloadProgress {
  downloaded: number;
  /** `null` when the server did not announce a length. */
  total: number | null;
}

export interface UpdaterStatus {
  state: UpdateState;
  currentVersion: string;
  channel: string;
  /** ISO 8601. */
  lastCheckAt: string | null;
  /** Kept through an `error` that happened after the update was found, so a retry can be offered. */
  available: AvailableUpdate | null;
  progress: DownloadProgress | null;
  error: UpdateError | null;
  /** The operator's kill switch is set for a newer release: update required. */
  required: boolean;
  notConfiguredReason: NotConfiguredReason | null;
  safeMode: SafeModeReason | null;
  /** Non-empty while `installing` means the restart is deferred until these finish. */
  waitingFor: BusyReason[];
  /** What the last failed launch said (a panic message), for the recovery page. */
  launchFailure: string | null;
}

/** What a running check is doing (`status::CheckPhase`). */
export type UpdateCheckPhase = "contacting" | "fallback" | "verifying" | "attemptFailed" | "done";

/**
 * One `updater://check-progress` event (`status::CheckProgress`);
 * `tests/fixtures/updater-check-progress.golden.json` pins the shape.
 */
export interface UpdateCheckProgress {
  phase: UpdateCheckPhase;
  /** `host` or `host:port` of the endpoint — never the full URL. */
  host: string | null;
  /** 1-based position of the endpoint in the list. */
  index: number;
  total: number;
  /** Present for `attemptFailed`. */
  failedStage: UpdateErrorStage | null;
  /** Since the check started. */
  elapsedMs: number;
  /** The limit for each request, after which it fails and the next endpoint is tried. */
  timeoutMs: number;
}

/** The client channels (`endpoints::parse_channel`). */
export type UpdateChannel = "stable" | "canary";

/** Where the effective channel came from (`endpoints::ChannelSource`). */
export type UpdateChannelSource = "env" | "endpointsFile" | "default";

/** Mirrors `endpoints::ChannelStatus` (`channel_status_serializes_as_the_settings_card_reads_it`). */
export interface UpdateChannelStatus {
  channel: UpdateChannel;
  source: UpdateChannelSource;
  /** `ACC_UPDATE_CHANNEL` decides; the setting has no effect until it is removed. */
  envLocked: boolean;
}

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function getUpdaterStatus(): Promise<UpdaterStatus> {
  return tauriInvoke<UpdaterStatus>("updater_status");
}

/** Resolves once the check has finished; `updater://status` fires while it runs. */
export function updaterCheckNow(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>("updater_check_now");
}

/**
 * Stops a running check at once; `updaterCheckNow` then resolves with the status back at idle (or
 * the offer still standing), without an error. `false` when no check was running.
 */
export function updaterCancelCheck(): Promise<boolean> {
  return invoke<boolean>("updater_cancel_check");
}

/**
 * Returns at once: the download and install run in the background and are reported through
 * `updater://status` / `updater://progress`. With nothing pending, Rust checks first and installs
 * what it finds.
 */
export function updaterInstallNow(): Promise<UpdaterStatus> {
  return invoke<UpdaterStatus>("updater_install_now");
}

/** The effective update channel and its source; quiet on failure, like `getUpdaterStatus`. */
export function getUpdateChannel(): Promise<UpdateChannelStatus> {
  return tauriInvoke<UpdateChannelStatus>("updater_channel_status");
}

/**
 * Writes the channel (and that channel's endpoints) to `update-endpoints.json`, which the launcher
 * reads too, then Rust re-checks on the new channel in the background (`updater://status`).
 * Refused while a check or install runs.
 */
export function setUpdateChannel(channel: UpdateChannel): Promise<UpdateChannelStatus> {
  return invoke<UpdateChannelStatus>("updater_set_channel", { channel });
}

/** Tells Rust the React app has mounted — the point at which a launch counts as having started. */
export function appFrontendReady(): Promise<void> {
  return tauriInvoke<void>("app_frontend_ready");
}

export function onUpdaterStatus(handler: (status: UpdaterStatus) => void): Promise<UnlistenFn> {
  return listen<UpdaterStatus>(UPDATER_STATUS_EVENT, (event) => handler(event.payload));
}

export function onUpdaterProgress(handler: (progress: DownloadProgress) => void): Promise<UnlistenFn> {
  return listen<DownloadProgress>(UPDATER_PROGRESS_EVENT, (event) => handler(event.payload));
}

export function onUpdaterCheckProgress(handler: (progress: UpdateCheckProgress) => void): Promise<UnlistenFn> {
  return listen<UpdateCheckProgress>(UPDATER_CHECK_PROGRESS_EVENT, (event) => handler(event.payload));
}
