import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getUpdateChannel,
  getUpdaterStatus,
  onUpdaterCheckProgress,
  onUpdaterProgress,
  onUpdaterStatus,
  setUpdateChannel,
  updaterCancelCheck,
  updaterCheckNow,
  updaterInstallNow,
  type DownloadProgress,
  type UpdateCheckProgress,
  type UpdateState,
  type UpdaterStatus,
} from "@/ipc/updater";
import { deferred, makeUpdaterStatus as status } from "@/test/fixtures";
import {
  selectUpdateActions,
  selectUpdateView,
  updaterInitialState,
  useUpdaterStore,
} from "./updaterStore";

vi.mock("@/ipc/updater", () => ({
  getUpdaterStatus: vi.fn(),
  getUpdateChannel: vi.fn(),
  setUpdateChannel: vi.fn(),
  onUpdaterStatus: vi.fn(),
  onUpdaterProgress: vi.fn(),
  onUpdaterCheckProgress: vi.fn(),
  updaterCancelCheck: vi.fn(),
  updaterCheckNow: vi.fn(),
  updaterInstallNow: vi.fn(),
}));

const getStatusMock = vi.mocked(getUpdaterStatus);
const onStatusMock = vi.mocked(onUpdaterStatus);
const onProgressMock = vi.mocked(onUpdaterProgress);
const checkNowMock = vi.mocked(updaterCheckNow);
const installNowMock = vi.mocked(updaterInstallNow);
const getChannelMock = vi.mocked(getUpdateChannel);
const setChannelMock = vi.mocked(setUpdateChannel);

const STATES: UpdateState[] = [
  "notConfigured",
  "idle",
  "checking",
  "upToDate",
  "available",
  "downloading",
  "installing",
  "error",
];

const OFFER = {
  version: "1.1.20",
  notes: null,
  force: false,
  kind: "update" as const,
  pubDate: null,
};

let emitStatus: (status: UpdaterStatus) => void;
let emitProgress: (progress: DownloadProgress) => void;
const unlistenStatus = vi.fn();
const unlistenProgress = vi.fn();
/** Every `init()` handle a test took, released afterwards so the store's shared subscription resets. */
let handles: (() => void)[] = [];

function init() {
  const unsubscribe = useUpdaterStore.getState().init();
  handles.push(unsubscribe);
  return unsubscribe;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("updaterStore", () => {
  beforeEach(() => {
    for (const mock of [getStatusMock, onStatusMock, onProgressMock, checkNowMock, installNowMock]) {
      mock.mockReset();
    }
    unlistenStatus.mockReset();
    unlistenProgress.mockReset();
    getStatusMock.mockResolvedValue(status());
    onStatusMock.mockImplementation((handler) => {
      emitStatus = handler;
      return Promise.resolve(unlistenStatus);
    });
    onProgressMock.mockImplementation((handler) => {
      emitProgress = handler;
      return Promise.resolve(unlistenProgress);
    });
    useUpdaterStore.setState(updaterInitialState);
  });

  afterEach(() => {
    handles.forEach((release) => release());
    handles = [];
  });

  describe("init()", () => {
    it("reads the status once and follows both events", async () => {
      getStatusMock.mockResolvedValue(status({ state: "upToDate", lastCheckAt: "2026-11-10T01:02:03Z" }));

      init();
      await flush();

      expect(getStatusMock).toHaveBeenCalledTimes(1);
      expect(onStatusMock).toHaveBeenCalledTimes(1);
      expect(onProgressMock).toHaveBeenCalledTimes(1);
      expect(useUpdaterStore.getState().status).toMatchObject({ state: "upToDate" });
    });

    it("is idempotent: a second call neither re-reads nor re-subscribes", async () => {
      init();
      init();
      await flush();

      expect(getStatusMock).toHaveBeenCalledTimes(1);
      expect(onStatusMock).toHaveBeenCalledTimes(1);
      expect(onProgressMock).toHaveBeenCalledTimes(1);
    });

    it("keeps listening until the last caller unsubscribes, and an unsubscribe counts only once", async () => {
      const first = init();
      const second = init();
      await flush();

      first();
      first();
      await flush();
      expect(unlistenStatus).not.toHaveBeenCalled();
      expect(unlistenProgress).not.toHaveBeenCalled();

      second();
      await flush();
      expect(unlistenStatus).toHaveBeenCalledTimes(1);
      expect(unlistenProgress).toHaveBeenCalledTimes(1);
    });

    it("subscribes afresh after everyone has let go (a StrictMode remount)", async () => {
      init()();
      await flush();
      init();
      await flush();

      expect(getStatusMock).toHaveBeenCalledTimes(2);
      expect(onStatusMock).toHaveBeenCalledTimes(2);
      expect(unlistenStatus).toHaveBeenCalledTimes(1);
    });

    it("lets go of a listener that was still registering when the caller unsubscribed", async () => {
      const registering = deferred<() => void>();
      onStatusMock.mockReturnValue(registering.promise);

      init()();
      registering.resolve(unlistenStatus);
      await flush();

      expect(unlistenStatus).toHaveBeenCalledTimes(1);
    });

    it("survives having no Tauri backend: no unhandled rejection, a local error instead of a status", async () => {
      getStatusMock.mockRejectedValue(new Error("no tauri"));
      onStatusMock.mockRejectedValue(new Error("no tauri"));
      onProgressMock.mockRejectedValue(new Error("no tauri"));

      const unsubscribe = init();
      await flush();
      unsubscribe();
      await flush();

      expect(useUpdaterStore.getState().status).toBeNull();
      expect(useUpdaterStore.getState().commandError).toBe("no tauri");
    });

    it("stringifies a rejection that is not an Error (a Rust `Err(String)`)", async () => {
      getStatusMock.mockRejectedValue("updater state unavailable");

      init();
      await flush();

      expect(useUpdaterStore.getState().commandError).toBe("updater state unavailable");
    });

    it("prefers an event that arrived before the first read returned", async () => {
      const read = deferred<UpdaterStatus>();
      getStatusMock.mockReturnValue(read.promise);

      init();
      await flush();
      emitStatus(status({ state: "checking" }));
      read.resolve(status({ state: "idle" }));
      await flush();

      expect(useUpdaterStore.getState().status?.state).toBe("checking");
    });
  });

  describe("events", () => {
    it.each(STATES)("a status event moves the view to %s", async (state) => {
      init();
      await flush();

      emitStatus(status({ state }));

      expect(useUpdaterStore.getState().status?.state).toBe(state);
      expect(selectUpdateView(useUpdaterStore.getState().status)).toBe(state);
    });

    it("replaces the whole status, not just the state", async () => {
      init();
      await flush();

      emitStatus(status({ state: "available", available: OFFER, lastCheckAt: "2026-11-10T01:02:03Z" }));
      emitStatus(status({ state: "upToDate", lastCheckAt: "2026-11-10T05:00:00Z" }));

      expect(useUpdaterStore.getState().status).toMatchObject({
        state: "upToDate",
        available: null,
        lastCheckAt: "2026-11-10T05:00:00Z",
      });
    });

    it("a progress event updates the bar without touching the rest of the status", async () => {
      init();
      await flush();
      const downloading = status({
        state: "downloading",
        available: OFFER,
        progress: { downloaded: 0, total: 4_194_304 },
        required: true,
      });
      emitStatus(downloading);

      emitProgress({ downloaded: 1_048_576, total: 4_194_304 });

      expect(useUpdaterStore.getState().progress).toEqual({ downloaded: 1_048_576, total: 4_194_304 });
      expect(useUpdaterStore.getState().status).toBe(downloading);
    });

    it("a status event brings its own progress, and clears it when the download is over", async () => {
      init();
      await flush();

      emitStatus(status({ state: "downloading", progress: { downloaded: 5, total: null } }));
      expect(useUpdaterStore.getState().progress).toEqual({ downloaded: 5, total: null });

      emitStatus(status({ state: "installing" }));
      expect(useUpdaterStore.getState().progress).toBeNull();
    });

    it("ignores a progress event that arrives after the download left the downloading state", async () => {
      init();
      await flush();
      emitStatus(status({ state: "installing" }));

      emitProgress({ downloaded: 4_194_304, total: 4_194_304 });

      expect(useUpdaterStore.getState().progress).toBeNull();
    });

    it("keeps a progress event that beats the first status read", async () => {
      init();

      emitProgress({ downloaded: 10, total: 100 });

      expect(useUpdaterStore.getState().progress).toEqual({ downloaded: 10, total: 100 });
    });

    it("a status event clears the message of an earlier failed command", async () => {
      checkNowMock.mockRejectedValue(new Error("boom"));
      init();
      await flush();
      await useUpdaterStore.getState().checkNow();
      expect(useUpdaterStore.getState().commandError).toBe("boom");

      emitStatus(status({ state: "checking" }));

      expect(useUpdaterStore.getState().commandError).toBeNull();
    });
  });

  describe("selectUpdateView()", () => {
    it("reads as idle while nothing is known, and as a local error after a failed command", () => {
      expect(selectUpdateView(null)).toBe("idle");
      expect(selectUpdateView(null, "no tauri")).toBe("error");
    });

    it.each(STATES)("%s is required when the kill switch is set — unless it is downloading or installing", (state) => {
      const view = selectUpdateView(status({ state, required: true }));

      expect(view).toBe(state === "downloading" || state === "installing" ? state : "required");
    });

    it("keeps the updater's own error as an error, with the offer a retry needs", () => {
      const failed = status({
        state: "error",
        available: OFFER,
        error: { endpoint: null, stage: "download", detail: "connection reset", elapsedMs: 5 },
      });

      expect(selectUpdateView(failed)).toBe("error");
      expect(selectUpdateActions(failed)).toEqual({ canCheck: true, canInstall: true });
    });

    it("lets a failed command turn any quiet state into an error, but never hide a download or the kill switch", () => {
      expect(selectUpdateView(status({ state: "available", available: OFFER }), "boom")).toBe("error");
      expect(selectUpdateView(status({ state: "upToDate" }), "boom")).toBe("error");
      expect(selectUpdateView(status({ state: "downloading" }), "boom")).toBe("downloading");
      expect(selectUpdateView(status({ state: "idle", required: true }), "boom")).toBe("required");
    });
  });

  describe("selectUpdateActions()", () => {
    it.each([
      ["no status yet", null, { canCheck: true, canInstall: false }],
      ["idle", status({ state: "idle" }), { canCheck: true, canInstall: false }],
      ["upToDate", status({ state: "upToDate" }), { canCheck: true, canInstall: false }],
      ["available", status({ state: "available", available: OFFER }), { canCheck: true, canInstall: true }],
      ["a failed check with no offer", status({ state: "error" }), { canCheck: true, canInstall: false }],
      ["a failed install with its offer", status({ state: "error", available: OFFER }), { canCheck: true, canInstall: true }],
      ["required while idle", status({ state: "idle", required: true }), { canCheck: true, canInstall: true }],
      ["required while checking", status({ state: "checking", required: true }), { canCheck: false, canInstall: false }],
      ["checking", status({ state: "checking" }), { canCheck: false, canInstall: false }],
      ["downloading", status({ state: "downloading", available: OFFER }), { canCheck: false, canInstall: false }],
      ["installing", status({ state: "installing", available: OFFER }), { canCheck: false, canInstall: false }],
      ["notConfigured", status({ state: "notConfigured" }), { canCheck: false, canInstall: false }],
      ["notConfigured with the kill switch", status({ state: "notConfigured", required: true }), { canCheck: false, canInstall: false }],
    ])("%s", (_name, current, expected) => {
      expect(selectUpdateActions(current)).toEqual(expected);
    });
  });

  describe("checkNow() / installNow()", () => {
    it("checkNow calls updater_check_now and applies the answer; installNow calls updater_install_now", async () => {
      checkNowMock.mockResolvedValue(status({ state: "available", available: OFFER }));
      installNowMock.mockResolvedValue(status({ state: "downloading", available: OFFER }));

      await useUpdaterStore.getState().checkNow();
      expect(checkNowMock).toHaveBeenCalledTimes(1);
      expect(useUpdaterStore.getState().status?.state).toBe("available");

      await useUpdaterStore.getState().installNow();
      expect(installNowMock).toHaveBeenCalledTimes(1);
      expect(useUpdaterStore.getState().status?.state).toBe("downloading");
    });

    it("raises the matching busy flag while the command is in flight and ignores a second click", async () => {
      const check = deferred<UpdaterStatus>();
      checkNowMock.mockReturnValue(check.promise);

      const first = useUpdaterStore.getState().checkNow();
      void useUpdaterStore.getState().checkNow();
      void useUpdaterStore.getState().installNow();

      expect(useUpdaterStore.getState()).toMatchObject({ checkBusy: true, installBusy: false });
      expect(checkNowMock).toHaveBeenCalledTimes(1);
      expect(installNowMock).not.toHaveBeenCalled();

      check.resolve(status({ state: "upToDate" }));
      await first;
      expect(useUpdaterStore.getState()).toMatchObject({ checkBusy: false, installBusy: false });
    });

    it("installNow raises installBusy, not checkBusy", async () => {
      const install = deferred<UpdaterStatus>();
      installNowMock.mockReturnValue(install.promise);

      const pending = useUpdaterStore.getState().installNow();

      expect(useUpdaterStore.getState()).toMatchObject({ checkBusy: false, installBusy: true });
      install.resolve(status({ state: "downloading" }));
      await pending;
      expect(useUpdaterStore.getState().installBusy).toBe(false);
    });

    it("discards an answer that an event has already overtaken", async () => {
      init();
      await flush();
      const install = deferred<UpdaterStatus>();
      installNowMock.mockReturnValue(install.promise);

      const pending = useUpdaterStore.getState().installNow();
      emitStatus(status({ state: "installing", available: OFFER }));
      install.resolve(status({ state: "downloading", available: OFFER }));
      await pending;

      expect(useUpdaterStore.getState().status?.state).toBe("installing");
    });

    it("surfaces a failed check as a local error, resets the busy flag and does not reject", async () => {
      checkNowMock.mockRejectedValue(new Error("endpoint unreachable"));

      await expect(useUpdaterStore.getState().checkNow()).resolves.toBeUndefined();

      const state = useUpdaterStore.getState();
      expect(state.commandError).toBe("endpoint unreachable");
      expect(state.checkBusy).toBe(false);
      expect(selectUpdateView(state.status, state.commandError)).toBe("error");
    });

    it("surfaces a failed install the same way, leaving the offer for a retry", async () => {
      const offered = status({ state: "available", available: OFFER });
      useUpdaterStore.setState({ status: offered });
      installNowMock.mockRejectedValue("signature mismatch");

      await expect(useUpdaterStore.getState().installNow()).resolves.toBeUndefined();

      const state = useUpdaterStore.getState();
      expect(state.commandError).toBe("signature mismatch");
      expect(state.installBusy).toBe(false);
      expect(state.status).toBe(offered);
      expect(selectUpdateActions(state.status).canInstall).toBe(true);
    });

    it("clears the previous failure when the next command starts, and when it succeeds", async () => {
      checkNowMock.mockRejectedValueOnce(new Error("first")).mockResolvedValueOnce(status({ state: "upToDate" }));

      await useUpdaterStore.getState().checkNow();
      expect(useUpdaterStore.getState().commandError).toBe("first");

      await useUpdaterStore.getState().checkNow();
      expect(useUpdaterStore.getState().commandError).toBeNull();
      expect(useUpdaterStore.getState().status?.state).toBe("upToDate");
    });
  });
});

describe("updaterStore — channel", () => {
  beforeEach(() => {
    getChannelMock.mockReset();
    setChannelMock.mockReset();
    useUpdaterStore.setState(updaterInitialState);
  });

  it("starts unknown and reads the channel once asked", async () => {
    expect(useUpdaterStore.getState().channel).toBeNull();
    getChannelMock.mockResolvedValue({ channel: "canary", source: "env", envLocked: true });

    await useUpdaterStore.getState().loadChannel();

    expect(useUpdaterStore.getState().channel).toEqual({ channel: "canary", source: "env", envLocked: true });
  });

  it("a failed read leaves the channel unknown and raises no command error", async () => {
    getChannelMock.mockRejectedValue(new Error("no tauri backend"));

    await useUpdaterStore.getState().loadChannel();

    expect(useUpdaterStore.getState().channel).toBeNull();
    expect(useUpdaterStore.getState().commandError).toBeNull();
  });

  it("setChannel stores Rust's answer and is busy only while in flight", async () => {
    const answer = deferred<{ channel: "canary"; source: "endpointsFile"; envLocked: false }>();
    setChannelMock.mockReturnValue(answer.promise);

    const pending = useUpdaterStore.getState().setChannel("canary");
    expect(setChannelMock).toHaveBeenCalledWith("canary");
    expect(useUpdaterStore.getState().channelBusy).toBe(true);
    answer.resolve({ channel: "canary", source: "endpointsFile", envLocked: false });
    await pending;

    expect(useUpdaterStore.getState().channelBusy).toBe(false);
    expect(useUpdaterStore.getState().channel?.channel).toBe("canary");
  });

  it("setChannel keeps the old channel and shows the error when Rust refuses", async () => {
    useUpdaterStore.setState({ channel: { channel: "stable", source: "default", envLocked: false } });
    setChannelMock.mockRejectedValue(new Error("busy"));

    await useUpdaterStore.getState().setChannel("canary");

    expect(useUpdaterStore.getState().channel?.channel).toBe("stable");
    expect(useUpdaterStore.getState().commandError).toBe("busy");
    expect(useUpdaterStore.getState().channelBusy).toBe(false);
  });

  it.each(["checkBusy", "installBusy", "channelBusy"] as const)(
    "setChannel does nothing while %s",
    async (busy) => {
      useUpdaterStore.setState({ [busy]: true });

      await useUpdaterStore.getState().setChannel("canary");

      expect(setChannelMock).not.toHaveBeenCalled();
    },
  );
});

describe("updaterStore — check progress and cancel", () => {
  const onCheckProgressMock = vi.mocked(onUpdaterCheckProgress);
  const cancelCheckMock = vi.mocked(updaterCancelCheck);
  const unlistenCheckProgress = vi.fn();
  let emitCheckProgress: (progress: UpdateCheckProgress) => void;
  let stop: () => void;

  const step = (overrides: Partial<UpdateCheckProgress> = {}): UpdateCheckProgress => ({
    phase: "contacting",
    host: "a.example.com",
    index: 1,
    total: 2,
    failedStage: null,
    elapsedMs: 0,
    timeoutMs: 20_000,
    ...overrides,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    for (const mock of [getStatusMock, onStatusMock, onProgressMock, checkNowMock, onCheckProgressMock, cancelCheckMock]) {
      mock.mockReset();
    }
    unlistenCheckProgress.mockReset();
    getStatusMock.mockReturnValue(new Promise(() => undefined));
    onStatusMock.mockImplementation((handler) => {
      emitStatus = handler;
      return Promise.resolve(vi.fn());
    });
    onProgressMock.mockResolvedValue(vi.fn());
    onCheckProgressMock.mockImplementation((handler) => {
      emitCheckProgress = handler;
      return Promise.resolve(unlistenCheckProgress);
    });
    useUpdaterStore.setState(updaterInitialState);
    handles.push(useUpdaterStore.getState().init());
    stop = useUpdaterStore.getState().followCheckProgress();
  });

  afterEach(() => {
    handles.forEach((release) => release());
    handles = [];
    vi.useRealTimers();
  });

  it("keeps the latest step of a running check and when its endpoint attempt started", () => {
    emitStatus(status({ state: "checking" }));
    expect(useUpdaterStore.getState().checkWaitSince).toBe(1_000_000);

    vi.setSystemTime(1_003_000);
    emitCheckProgress(step());
    expect(useUpdaterStore.getState()).toMatchObject({ checkProgress: step(), checkWaitSince: 1_003_000 });

    // A failure keeps the attempt's clock; the fallback that follows restarts it.
    vi.setSystemTime(1_023_000);
    emitCheckProgress(step({ phase: "attemptFailed", failedStage: "tcp" }));
    expect(useUpdaterStore.getState().checkWaitSince).toBe(1_003_000);
    vi.setSystemTime(1_023_001);
    emitCheckProgress(step({ phase: "fallback", index: 2, host: "b.example.com" }));
    expect(useUpdaterStore.getState()).toMatchObject({
      checkProgress: { phase: "fallback", index: 2, host: "b.example.com" },
      checkWaitSince: 1_023_001,
    });
  });

  it("drops the progress when the check ends, and ignores a step that arrives after it", () => {
    emitStatus(status({ state: "checking" }));
    emitCheckProgress(step());

    emitStatus(status({ state: "upToDate" }));
    expect(useUpdaterStore.getState()).toMatchObject({ checkProgress: null, checkWaitSince: null });

    emitCheckProgress(step({ phase: "verifying" }));
    expect(useUpdaterStore.getState().checkProgress).toBeNull();
  });

  it("a new check starts without the last check's host", () => {
    emitStatus(status({ state: "checking" }));
    emitCheckProgress(step({ host: "old.example.com" }));
    emitStatus(status({ state: "idle" }));
    emitStatus(status({ state: "checking" }));

    expect(useUpdaterStore.getState().checkProgress).toBeNull();
  });

  it("stops following when the card lets go", async () => {
    stop();
    await vi.runAllTimersAsync();
    expect(unlistenCheckProgress).toHaveBeenCalledTimes(1);
  });

  it("cancelCheck asks Rust to cancel; the check's answer then lands at idle with no error", async () => {
    const answer = deferred<UpdaterStatus>();
    checkNowMock.mockReturnValue(answer.promise);
    // What Rust does on a cancel: an `updater://status` back at idle, then the check's answer.
    cancelCheckMock.mockImplementation(() => {
      emitStatus(status({ state: "idle" }));
      answer.resolve(status({ state: "idle" }));
      return Promise.resolve(true);
    });

    const check = useUpdaterStore.getState().checkNow();
    emitStatus(status({ state: "checking" }));
    expect(useUpdaterStore.getState().checkBusy).toBe(true);

    await useUpdaterStore.getState().cancelCheck();
    await check;

    expect(cancelCheckMock).toHaveBeenCalledTimes(1);
    expect(useUpdaterStore.getState()).toMatchObject({ checkBusy: false, commandError: null, checkProgress: null });
    expect(useUpdaterStore.getState().status).toMatchObject({ state: "idle", error: null });
  });

  it("a failed cancel shows as a command error", async () => {
    cancelCheckMock.mockRejectedValue(new Error("no updater"));

    await useUpdaterStore.getState().cancelCheck();

    expect(useUpdaterStore.getState().commandError).toBe("no updater");
  });
});
