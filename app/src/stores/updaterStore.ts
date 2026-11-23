import { create } from "zustand";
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
  type UpdateChannel,
  type UpdateChannelStatus,
  type UpdaterStatus,
} from "@/ipc/updater";

/** What the UI shows: the updater's `state`, except that a kill switch ("update required") outranks it. */
export type UpdateViewKind =
  | "notConfigured"
  | "idle"
  | "checking"
  | "upToDate"
  | "available"
  | "downloading"
  | "installing"
  | "error"
  | "required";

/**
 * `required` outranks every state but `downloading`/`installing`, which keep priority so the
 * progress stays visible. A failed command (`commandError`) is a local `error` — anything else
 * the updater reports, including its own `error` state, comes through `status`. No status yet
 * reads as `idle`: nothing is known, and a check is still allowed.
 */
export function selectUpdateView(
  status: UpdaterStatus | null,
  commandError: string | null = null,
): UpdateViewKind {
  if (status?.state === "downloading" || status?.state === "installing") {
    return status.state;
  }
  if (status?.required) {
    return "required";
  }
  if (commandError !== null) {
    return "error";
  }
  return status?.state ?? "idle";
}

/**
 * Which buttons may act. Nothing while a check, download or install is running or the updater is
 * off; install needs something to install — an offer, a kill switch (Rust checks first and installs
 * what it finds), or a failed attempt that left its offer standing.
 */
export function selectUpdateActions(status: UpdaterStatus | null): {
  canCheck: boolean;
  canInstall: boolean;
} {
  const state = status?.state;
  const locked =
    state === "checking" ||
    state === "downloading" ||
    state === "installing" ||
    state === "notConfigured";
  return {
    canCheck: !locked,
    canInstall:
      !locked &&
      status !== null &&
      (state === "available" || status.required || (state === "error" && status.available !== null)),
  };
}

export interface UpdaterState {
  status: UpdaterStatus | null;
  /** The latest `updater://progress` (or the status' own); only meaningful while `downloading`. */
  progress: DownloadProgress | null;
  /** A button's command is in flight. Only the command: a running check/download shows in `status`. */
  checkBusy: boolean;
  installBusy: boolean;
  /** The message of the last failed command (`ipc/invoke.ts` already toasted a check/install). */
  commandError: string | null;
  /** The effective update channel and its source; `null` until read (or when it could not be). */
  channel: UpdateChannelStatus | null;
  /** `setChannel` is in flight. */
  channelBusy: boolean;
  /** The latest `updater://check-progress` of the running check; `null` outside a check. */
  checkProgress: UpdateCheckProgress | null;
  /** `Date.now()` when the check, or its current endpoint attempt, started; `null` outside a check. */
  checkWaitSince: number | null;
  /** Reads the status once and follows `updater://status` / `updater://progress`. Returns the unsubscribe. */
  init: () => () => void;
  checkNow: () => Promise<void>;
  /** Asks Rust to stop the running check; the status then comes back idle, without an error. */
  cancelCheck: () => Promise<void>;
  /** Follows `updater://check-progress` (the update card, while mounted). Returns the unsubscribe. */
  followCheckProgress: () => () => void;
  installNow: () => Promise<void>;
  /** Reads the channel once (Settings mounts the card). A failure leaves `channel` as it was. */
  loadChannel: () => Promise<void>;
  /** Writes the channel; Rust then re-checks on it and reports through `updater://status`. */
  setChannel: (channel: UpdateChannel) => Promise<void>;
}

export const updaterInitialState = {
  status: null as UpdaterStatus | null,
  progress: null as DownloadProgress | null,
  checkBusy: false,
  installBusy: false,
  commandError: null as string | null,
  channel: null as UpdateChannelStatus | null,
  channelBusy: false,
  checkProgress: null as UpdateCheckProgress | null,
  checkWaitSince: null as number | null,
};

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const useUpdaterStore = create<UpdaterState>((set, get) => {
  // `init()` is called from every place that needs live status, so the subscription is shared and
  // lives until the last caller lets go.
  let callers = 0;
  let unsubscribe: (() => void) | null = null;

  /**
   * An event is the updater's own word: it clears a stale command failure. Starting or leaving a
   * check drops the last check's progress, so a new check never shows an old host.
   */
  function applyStatus(status: UpdaterStatus) {
    const checking = status.state === "checking";
    const wasChecking = get().status?.state === "checking";
    set({
      status,
      progress: status.progress,
      commandError: null,
      ...(checking === wasChecking
        ? {}
        : { checkProgress: null, checkWaitSince: checking ? Date.now() : null }),
    });
  }

  function applyCheckProgress(checkProgress: UpdateCheckProgress) {
    // Rust sends `checking` before the first step; a step after the check ended is a leftover.
    if (get().status?.state !== "checking") {
      return;
    }
    const newAttempt = checkProgress.phase === "contacting" || checkProgress.phase === "fallback";
    set({
      checkProgress,
      checkWaitSince: newAttempt ? Date.now() : (get().checkWaitSince ?? Date.now()),
    });
  }

  /**
   * A command's answer is only a snapshot from when Rust built it. If an event replaced `status`
   * while the command was in flight, that event is newer — keep it.
   */
  function applyAnswer(before: UpdaterStatus | null, status: UpdaterStatus) {
    if (get().status === before) {
      applyStatus(status);
    }
  }

  function applyProgress(progress: DownloadProgress) {
    // A progress event that outlives the download must not bring a stale bar back.
    const state = get().status?.state;
    if (state === undefined || state === "downloading") {
      set({ progress });
    }
  }

  function subscribe(): () => void {
    const before = get().status;
    getUpdaterStatus()
      .then((status) => applyAnswer(before, status))
      .catch((err: unknown) => {
        if (get().status === before) {
          set({ commandError: messageOf(err) });
        }
      });
    // No Tauri backend (tests / web preview): `listen()` rejects and the card keeps its idle look.
    const listeners = [onUpdaterStatus(applyStatus), onUpdaterProgress(applyProgress)].map((listener) =>
      listener.catch(() => undefined),
    );
    return () => {
      for (const listener of listeners) {
        void listener.then((unlisten) => unlisten?.());
      }
    };
  }

  async function run(busy: "checkBusy" | "installBusy", command: () => Promise<UpdaterStatus>) {
    if (get().checkBusy || get().installBusy) {
      return;
    }
    const before = get().status;
    set({ [busy]: true, commandError: null });
    try {
      applyAnswer(before, await command());
    } catch (err) {
      set({ commandError: messageOf(err) });
    } finally {
      set({ [busy]: false });
    }
  }

  return {
    ...updaterInitialState,

    init: () => {
      callers += 1;
      if (callers === 1) {
        unsubscribe = subscribe();
      }
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        callers -= 1;
        if (callers === 0) {
          unsubscribe?.();
          unsubscribe = null;
        }
      };
    },

    checkNow: () => run("checkBusy", updaterCheckNow),

    installNow: () => run("installBusy", updaterInstallNow),

    cancelCheck: async () => {
      try {
        await updaterCancelCheck();
      } catch (err) {
        set({ commandError: messageOf(err) });
      }
    },

    followCheckProgress: () => {
      // No Tauri backend (tests / web preview): `listen()` rejects and no progress is shown.
      const listener = onUpdaterCheckProgress(applyCheckProgress).catch(() => undefined);
      return () => {
        void listener.then((unlisten) => unlisten?.());
      };
    },

    loadChannel: async () => {
      try {
        set({ channel: await getUpdateChannel() });
      } catch {
        // No Tauri backend (tests / web preview): the card falls back to `status.channel`.
      }
    },

    setChannel: async (channel) => {
      if (get().checkBusy || get().installBusy || get().channelBusy) {
        return;
      }
      set({ channelBusy: true, commandError: null });
      try {
        set({ channel: await setUpdateChannel(channel) });
      } catch (err) {
        set({ commandError: messageOf(err) });
      } finally {
        set({ channelBusy: false });
      }
    },
  };
});
