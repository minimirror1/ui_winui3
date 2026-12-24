import { create } from "zustand";
import {
  deviceCancelMotionTransfer,
  devicePullMotionFile,
  devicePushMotionFile,
} from "@/ipc/motionFiles";
import type { MotionPullDto } from "@/ipc/MotionPullDto";
import type { MotionPushChoiceDto } from "@/ipc/MotionPushChoiceDto";
import type { MotionPushDto } from "@/ipc/MotionPushDto";
import type { MotionPushStart } from "@/ipc/MotionPushStart";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import type { TransferSample } from "@/routes/device-detail/MotionTab/transferProgress";

/** `docs/motion-file-transfer.md` §2: `MAX_MOTION_FILE_BYTES`. Checked here too so an oversized
 * pick never reaches `devicePushMotionFile`. */
export const MAX_MOTION_FILE_BYTES = 2 * 1024 * 1024;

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

/** An i18n key + params; translated where it is rendered, so a language switch re-renders it. */
export interface MotionMessage {
  key: string;
  params?: Record<string, string>;
}

/** How a transfer ended: `ok` = stored/verified, `cancelled` = the user stopped it, else `failed`. */
export type MotionOutcome = "ok" | "failed" | "cancelled";

function outcomeOf(result: { success: boolean; cancelled: boolean }): MotionOutcome {
  return result.success ? "ok" : result.cancelled ? "cancelled" : "failed";
}

/** Which file a successful result was for and when it came back (`Date.now()`). */
export interface TransferDone {
  name: string;
  at: number;
}

/**
 * The transfer in flight. Built when a transfer starts and advanced by each
 * `motion://transfer-progress` event; `active` is `null` whenever nothing is running.
 *
 * `start` is kept alongside `latest` because speed and ETA are measured between the two — the
 * panel never derives progress from elapsed time on its own.
 */
export interface ActiveMotionTransfer {
  deviceId: number;
  /** `"pull"` labels the panel "Receiving", `"push"` labels it "Sending". */
  direction: "pull" | "push";
  name: string;
  /** When it began: tells one transfer from the next. */
  startedAt: number;
  /** Where speed and ETA count from: a resumed push starts at the bytes the device already had. */
  start: TransferSample;
  latest: TransferSample;
  /**
   * The denominator. A push knows it from the picked file; a pull starts with the size
   * `device_list_motion_files` reported for the selected row and replaces it with the real
   * total once the end-of-file chunk arrives (`0x24` states no file length before then).
   */
  totalBytes: number;
  /** Command retransmissions in **this** transfer, straight from the event. Resets with it. */
  retries: number;
}

/** A push waiting for the user: the device already holds something, and nothing has been sent. */
export interface PushPrompt {
  deviceId: number;
  file: File;
  name: string;
  choice: MotionPushChoiceDto;
}

export type PushAnswer = "resume" | "startOver" | "cancel";

/** The last finished pull/push for one device — kept after the Motion tab unmounts. */
export interface DeviceMotionResults {
  pullResult: MotionPullDto | null;
  pullDone: TransferDone | null;
  pullError: MotionMessage | null;
  pushResult: MotionPushDto | null;
  pushDone: TransferDone | null;
  pushError: MotionMessage | null;
  /** Bumped when a push stored a file, so a mounted Motion tab knows to re-list. */
  listingVersion: number;
}

export const EMPTY_MOTION_RESULTS: DeviceMotionResults = {
  pullResult: null,
  pullDone: null,
  pullError: null,
  pushResult: null,
  pushDone: null,
  pushError: null,
  listingVersion: 0,
};

interface MotionTransferState {
  /** One at a time, app-wide: the backend has a single serial link. */
  active: ActiveMotionTransfer | null;
  pushPrompt: PushPrompt | null;
  /** The most recently finished transfer, for the shell's one-shot "finished" announcement. */
  lastFinished: { direction: "pull" | "push"; name: string; outcome: MotionOutcome } | null;
  results: Record<number, DeviceMotionResults>;
  /** The push reliability level the user chose; `null` until they do, which is the default level. */
  reliability: number | null;
  setReliability: (level: number) => void;
  pull: (deviceId: number, path: string, name: string, listedSize: number) => Promise<void>;
  push: (deviceId: number, file: File, name: string, start?: MotionPushStart) => Promise<void>;
  /** "cancel" sends nothing: what the device holds stays there. */
  answerPush: (answer: PushAnswer) => Promise<void>;
  cancel: () => Promise<void>;
  applyProgress: (payload: MotionTransferProgressPayload) => void;
  clearPush: (deviceId: number) => void;
  reset: () => void;
}

/** Bumped by `reset()` so a transfer started before it can't write into the fresh state. */
let generation = 0;

export const useMotionTransferStore = create<MotionTransferState>((set, get) => {
  function patchResults(deviceId: number, patch: Partial<DeviceMotionResults>) {
    set((state) => ({
      results: {
        ...state.results,
        [deviceId]: { ...(state.results[deviceId] ?? EMPTY_MOTION_RESULTS), ...patch },
      },
    }));
  }

  /** Both counters begin at zero, so the retry count on screen is this transfer's. */
  function begin(deviceId: number, direction: "pull" | "push", name: string, totalBytes: number) {
    const atMs = Date.now();
    set({
      active: {
        deviceId,
        direction,
        name,
        startedAt: atMs,
        start: { bytes: 0, atMs },
        latest: { bytes: 0, atMs },
        totalBytes,
        retries: 0,
      },
      pushPrompt: null,
      lastFinished: null,
    });
  }

  function finish(direction: "pull" | "push", name: string, outcome: MotionOutcome) {
    set({ active: null, lastFinished: { direction, name, outcome } });
  }

  function errorText(err: unknown) {
    return err instanceof Error ? err.message : String(err);
  }

  return {
    active: null,
    pushPrompt: null,
    lastFinished: null,
    results: {},
    reliability: null,

    setReliability: (level) => set({ reliability: level }),

    pull: async (deviceId, path, name, listedSize) => {
      if (get().active !== null) {
        return;
      }
      const gen = generation;
      patchResults(deviceId, { pullResult: null, pullError: null });
      // The listing's size is the only total available until the end-of-file chunk arrives.
      begin(deviceId, "pull", name, listedSize);
      let outcome: MotionOutcome = "failed";
      try {
        const result = await devicePullMotionFile(deviceId, path);
        if (gen !== generation) return;
        patchResults(deviceId, { pullResult: result, pullDone: { name, at: Date.now() } });
        outcome = outcomeOf(result);
        // `crcMatches` is false on a cancel as well as on a mismatch, so a cancelled pull never
        // writes a half-assembled file to disk.
        if (result.crcMatches) {
          downloadMotionFile(name, result.bytes);
        }
      } catch (err) {
        if (gen !== generation) return;
        patchResults(deviceId, {
          pullError: { key: "DeviceDetail_Motion_pullError", params: { message: errorText(err) } },
        });
      }
      finish("pull", name, outcome);
    },

    push: async (deviceId, file, name, start) => {
      if (get().active !== null) {
        return;
      }
      patchResults(deviceId, { pushResult: null, pushError: null });
      const trimmedName = name.trim();
      if (file.size > MAX_MOTION_FILE_BYTES) {
        patchResults(deviceId, { pushError: { key: "DeviceDetail_MotionSizeTooLarge" } });
        return;
      }
      if (!isValidPushName(trimmedName)) {
        patchResults(deviceId, { pushError: { key: "DeviceDetail_MotionInvalidName" } });
        return;
      }

      const gen = generation;
      const { reliability } = get();
      begin(deviceId, "push", trimmedName, file.size);
      let outcome: MotionOutcome = "failed";
      try {
        const buffer = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buffer));
        const result = await devicePushMotionFile(
          deviceId,
          `Motion/${trimmedName}`,
          bytes,
          reliability,
          start ?? null,
        );
        if (gen !== generation) return;
        if (result.outcome === "pushNeedsChoice" && result.choice) {
          set({ active: null, pushPrompt: { deviceId, file, name: trimmedName, choice: result.choice } });
          return;
        }
        const previous = get().results[deviceId] ?? EMPTY_MOTION_RESULTS;
        patchResults(deviceId, {
          pushResult: result,
          pushDone: { name: trimmedName, at: Date.now() },
          listingVersion: previous.listingVersion + (result.matched ? 1 : 0),
        });
        outcome = outcomeOf(result);
      } catch (err) {
        if (gen !== generation) return;
        patchResults(deviceId, {
          pushError: { key: "DeviceDetail_Motion_pushError", params: { message: errorText(err) } },
        });
      }
      finish("push", trimmedName, outcome);
    },

    answerPush: async (answer) => {
      const prompt = get().pushPrompt;
      set({ pushPrompt: null });
      if (prompt === null || answer === "cancel") {
        return;
      }
      const { deviceId, file, name, choice } = prompt;
      const { heldTotalBytes, heldCrc32 } = choice;
      await get().push(
        deviceId,
        file,
        name,
        answer === "resume" ? { kind: "resume" } : { kind: "startOver", heldTotalBytes, heldCrc32 },
      );
    },

    /**
     * Safe to press at any moment while a transfer is up: if it finished between the last
     * progress event and the click, the command answers "nothing in progress" instead of failing.
     * The outcome is reported by the transfer itself (`cancelled: true`), and an IPC rejection is
     * swallowed rather than stacking a second error on the one the transfer is about to report.
     */
    cancel: async () => {
      try {
        await deviceCancelMotionTransfer();
      } catch {
        // Intentionally ignored — see above.
      }
    },

    /**
     * One progress event. Ignored when nothing is running (an event for a transfer this app did
     * not start has no panel and no cancel context) or when it is for another device.
     */
    applyProgress: (payload) => {
      const active = get().active;
      if (active === null || payload.deviceId !== active.deviceId) {
        return;
      }
      const atMs = Date.now();
      const resumed = payload.resumedFromBytes;
      set({
        active: {
          ...active,
          start: resumed === active.start.bytes ? active.start : { bytes: resumed, atMs },
          latest: { bytes: payload.transferredBytes, atMs },
          // A pull's real total only arrives with the end-of-file chunk; until then the listing
          // size stays in place rather than being overwritten with null.
          totalBytes: payload.totalBytes ?? active.totalBytes,
          retries: payload.retries,
        },
      });
    },

    clearPush: (deviceId) => patchResults(deviceId, { pushResult: null, pushError: null }),

    reset: () => {
      generation += 1;
      set({ active: null, pushPrompt: null, lastFinished: null, results: {}, reliability: null });
    },
  };
});
