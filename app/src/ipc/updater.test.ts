import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useToastStore } from "@/stores/toastStore";
import {
  appFrontendReady,
  getUpdateChannel,
  getUpdaterStatus,
  onUpdaterCheckProgress,
  onUpdaterProgress,
  onUpdaterStatus,
  setUpdateChannel,
  updaterCancelCheck,
  updaterCheckNow,
  updaterInstallNow,
  type AvailableUpdate,
  type DownloadProgress,
  type UpdateChannelStatus,
  type UpdateCheckProgress,
  type UpdateError,
  type UpdaterStatus,
} from "./updater";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const tauriInvokeMock = vi.mocked(tauriInvoke);
const listenMock = vi.mocked(listen);

/**
 * The contract both sides read: `tests/status_contract.rs` proves Rust serializes exactly this, so
 * a key the TypeScript mirror lacks (or invents) fails here.
 */
const GOLDEN = JSON.parse(
  readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../src-tauri/crates/acc-update/tests/fixtures/updater-status.golden.json",
    ),
    "utf-8",
  ),
) as Record<string, unknown>;

// `Record<keyof T, true>` makes the compiler reject a key that is missing from, or not in, the
// interface — so the interface and these key sets cannot drift apart from each other either.
const STATUS_KEYS: Record<keyof UpdaterStatus, true> = {
  state: true,
  currentVersion: true,
  channel: true,
  lastCheckAt: true,
  available: true,
  progress: true,
  error: true,
  required: true,
  notConfiguredReason: true,
  safeMode: true,
  waitingFor: true,
  launchFailure: true,
};
const AVAILABLE_KEYS: Record<keyof AvailableUpdate, true> = {
  version: true,
  notes: true,
  force: true,
  kind: true,
  pubDate: true,
};
const PROGRESS_KEYS: Record<keyof DownloadProgress, true> = { downloaded: true, total: true };
const ERROR_KEYS: Record<keyof UpdateError, true> = {
  endpoint: true,
  stage: true,
  detail: true,
  elapsedMs: true,
};

/** `updater://check-progress`; `check_progress_serializes_exactly_the_golden_shape` proves Rust sends it. */
const CHECK_PROGRESS_GOLDEN = JSON.parse(
  readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../src-tauri/crates/acc-update/tests/fixtures/updater-check-progress.golden.json",
    ),
    "utf-8",
  ),
) as UpdateCheckProgress;
const CHECK_PROGRESS_KEYS: Record<keyof UpdateCheckProgress, true> = {
  phase: true,
  host: true,
  index: true,
  total: true,
  failedStage: true,
  elapsedMs: true,
  timeoutMs: true,
};

const sortedKeys = (value: object) => Object.keys(value).sort();

/** `endpoints::ChannelStatus` as `channel_status_serializes_as_the_settings_card_reads_it` pins it. */
const RUST_CHANNEL_STATUS = { channel: "canary", source: "endpointsFile", envLocked: false };
const CHANNEL_KEYS: Record<keyof UpdateChannelStatus, true> = { channel: true, source: true, envLocked: true };

describe("ipc/updater — TypeScript mirror of the Rust status contract", () => {
  it("has exactly the keys of the golden UpdaterStatus", () => {
    expect(sortedKeys(STATUS_KEYS)).toEqual(sortedKeys(GOLDEN));
  });

  it.each([
    ["available", AVAILABLE_KEYS],
    ["progress", PROGRESS_KEYS],
    ["error", ERROR_KEYS],
  ])("has exactly the keys of the golden %s object", (field, keys) => {
    expect(sortedKeys(keys)).toEqual(sortedKeys(GOLDEN[field] as object));
  });

  it("has exactly the keys of the golden CheckProgress", () => {
    expect(sortedKeys(CHECK_PROGRESS_KEYS)).toEqual(sortedKeys(CHECK_PROGRESS_GOLDEN));
  });

  it("has exactly the keys of Rust's ChannelStatus", () => {
    expect(sortedKeys(CHANNEL_KEYS)).toEqual(sortedKeys(RUST_CHANNEL_STATUS));
  });
});

describe("ipc/updater — commands", () => {
  beforeEach(() => {
    tauriInvokeMock.mockReset();
    listenMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("invokes exactly updater_status, updater_check_now, updater_install_now and app_frontend_ready", async () => {
    tauriInvokeMock.mockResolvedValue(GOLDEN);

    await expect(getUpdaterStatus()).resolves.toEqual(GOLDEN);
    await expect(updaterCheckNow()).resolves.toEqual(GOLDEN);
    await expect(updaterInstallNow()).resolves.toEqual(GOLDEN);
    await appFrontendReady();

    expect(tauriInvokeMock.mock.calls.map(([command]) => command)).toEqual([
      "updater_status",
      "updater_check_now",
      "updater_install_now",
      "app_frontend_ready",
    ]);
  });

  it("toasts and rethrows a failed check or install, but not a failed status read or ready signal", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("no updater"));

    await expect(getUpdaterStatus()).rejects.toThrow("no updater");
    await expect(appFrontendReady()).rejects.toThrow("no updater");
    expect(useToastStore.getState().toasts).toHaveLength(0);

    // Distinct messages: identical sticky error toasts collapse into one.
    tauriInvokeMock.mockRejectedValueOnce(new Error("check failed"));
    tauriInvokeMock.mockRejectedValueOnce(new Error("install failed"));
    await expect(updaterCheckNow()).rejects.toThrow("check failed");
    await expect(updaterInstallNow()).rejects.toThrow("install failed");
    expect(useToastStore.getState().toasts).toHaveLength(2);
  });
});

describe("ipc/updater — cancel", () => {
  beforeEach(() => {
    tauriInvokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("invokes updater_cancel_check and hands back whether a check was running", async () => {
    tauriInvokeMock.mockResolvedValue(true);

    await expect(updaterCancelCheck()).resolves.toBe(true);

    expect(tauriInvokeMock.mock.calls.map(([command, args]) => [command, args])).toEqual([
      ["updater_cancel_check", undefined],
    ]);
  });
});

describe("ipc/updater — channel commands", () => {
  beforeEach(() => {
    tauriInvokeMock.mockReset();
    useToastStore.setState({ toasts: [] });
  });

  it("reads with updater_channel_status and writes with updater_set_channel { channel }", async () => {
    tauriInvokeMock.mockResolvedValue(RUST_CHANNEL_STATUS);

    await expect(getUpdateChannel()).resolves.toEqual(RUST_CHANNEL_STATUS);
    await expect(setUpdateChannel("canary")).resolves.toEqual(RUST_CHANNEL_STATUS);

    expect(tauriInvokeMock.mock.calls.map(([command, args]) => [command, args])).toEqual([
      ["updater_channel_status", undefined],
      ["updater_set_channel", { channel: "canary" }],
    ]);
  });

  it("toasts and rethrows a refused change, but not a failed read", async () => {
    tauriInvokeMock.mockRejectedValue(new Error("busy"));

    await expect(getUpdateChannel()).rejects.toThrow("busy");
    expect(useToastStore.getState().toasts).toHaveLength(0);

    await expect(setUpdateChannel("stable")).rejects.toThrow("busy");
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });
});

describe("ipc/updater — events", () => {
  beforeEach(() => {
    listenMock.mockReset();
  });

  it("subscribes to updater://status and updater://progress and hands the handler the payload", async () => {
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);
    const onStatus = vi.fn();
    const onProgress = vi.fn();

    await expect(onUpdaterStatus(onStatus)).resolves.toBe(unlisten);
    await expect(onUpdaterProgress(onProgress)).resolves.toBe(unlisten);

    expect(listenMock.mock.calls.map(([event]) => event)).toEqual([
      "updater://status",
      "updater://progress",
    ]);
    const [statusCallback, progressCallback] = listenMock.mock.calls.map(([, callback]) => callback);
    statusCallback({ event: "updater://status", id: 1, payload: GOLDEN });
    progressCallback({ event: "updater://progress", id: 2, payload: GOLDEN.progress });

    expect(onStatus).toHaveBeenCalledWith(GOLDEN);
    expect(onProgress).toHaveBeenCalledWith({ downloaded: 1_048_576, total: 4_194_304 });
  });

  it("subscribes to updater://check-progress and hands the handler the payload", async () => {
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);
    const onCheckProgress = vi.fn();

    await expect(onUpdaterCheckProgress(onCheckProgress)).resolves.toBe(unlisten);

    expect(listenMock.mock.calls.map(([event]) => event)).toEqual(["updater://check-progress"]);
    const [, callback] = listenMock.mock.calls[0];
    callback({ event: "updater://check-progress", id: 3, payload: CHECK_PROGRESS_GOLDEN });
    expect(onCheckProgress).toHaveBeenCalledWith(CHECK_PROGRESS_GOLDEN);
  });
});
