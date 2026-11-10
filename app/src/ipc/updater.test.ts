import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useToastStore } from "@/stores/toastStore";
import {
  appFrontendReady,
  getUpdaterStatus,
  onUpdaterProgress,
  onUpdaterStatus,
  updaterCheckNow,
  updaterInstallNow,
  type AvailableUpdate,
  type DownloadProgress,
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

const sortedKeys = (value: object) => Object.keys(value).sort();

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

    await expect(updaterCheckNow()).rejects.toThrow("no updater");
    await expect(updaterInstallNow()).rejects.toThrow("no updater");
    expect(useToastStore.getState().toasts).toHaveLength(2);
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
});
