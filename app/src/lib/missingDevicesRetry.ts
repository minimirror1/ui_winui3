import type { DeviceDto } from "@/ipc/DeviceDto";

/** `docs/scan-saved-devices-plan.md` §5.2 — "three attempts at +10, +20, +30 s". */
export const RETRY_INTERVAL_MS = 10_000;
export const RETRY_MAX_ATTEMPTS = 3;

export type RetryPhase = "idle" | "waiting" | "pinging" | "done";
export type RetryOutcome = "all-found" | "exhausted" | "cancelled";

export interface RetryState {
  phase: RetryPhase;
  /** Still missing, ascending. */
  missingIds: number[];
  /** `0` while idle; `1..=RETRY_MAX_ATTEMPTS` once started. */
  attempt: number;
  maxAttempts: number;
  /** `deps.now() + RETRY_INTERVAL_MS` while waiting, else `null`. */
  nextAttemptAt: number | null;
  outcome: RetryOutcome | null;
}

export interface RetryDeps {
  /** `devicePingSilent`; a rejection counts as "not found". */
  ping: (id: number) => Promise<DeviceDto | null>;
  /** `deviceStore.getState().isScanning`. */
  isScanning: () => boolean;
  /** `deviceStore.getState().addFoundDevice`. */
  onFound: (device: DeviceDto) => void;
  /** → `appendScanLog`'s `Retry*` lines. */
  onLog: (entry: { id: number; found: boolean; attempt: number }) => void;
  /** → `missingDevicesStore.setState`. Called with a fresh object after every state change. */
  onChange: (state: RetryState) => void;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export interface MissingDevicesRetry {
  /** No-op if `missingIds` is empty; cancels and restarts at attempt 1 if already running. */
  start(missingIds: number[]): void;
  /** Idempotent — a no-op once already `idle` or `done`. */
  cancel(): void;
  /**
   * `docs/scan-saved-devices-plan.md` §10 F1 — fires the pending round immediately instead of
   * waiting out the timer, without consuming an extra attempt (the same `attempt` runs). A no-op
   * outside `waiting` (idle, already pinging, or done).
   */
  retryNow(): void;
  getState(): RetryState;
}

export const initialRetryState: RetryState = {
  phase: "idle",
  missingIds: [],
  attempt: 0,
  maxAttempts: RETRY_MAX_ATTEMPTS,
  nextAttemptAt: null,
  outcome: null,
};

/**
 * No React, no Zustand, no Tauri import — timers and the ping call are injected so vitest fake
 * timers and mocks drive it directly (`docs/scan-saved-devices-plan.md` §5.1/§5.2).
 *
 * `generation` is bumped by every `start`/`cancel`; a round or timer captures the generation it
 * was launched under and checks it again after every `await`, so a ping that resolves after the
 * cycle moved on (cancelled, or restarted by a new scan) is silently dropped — no `onFound`, no
 * state write, no stale `onLog` line.
 */
export function createMissingDevicesRetry(deps: RetryDeps): MissingDevicesRetry {
  let state: RetryState = { ...initialRetryState };
  let generation = 0;
  let timerHandle: unknown = null;

  function setState(next: RetryState) {
    state = next;
    deps.onChange(state);
  }

  function clearTimer() {
    if (timerHandle !== null) {
      deps.clearTimeout(timerHandle);
      timerHandle = null;
    }
  }

  function finishDone(missingIds: number[], attempt: number, outcome: RetryOutcome) {
    setState({
      phase: "done",
      missingIds,
      attempt,
      maxAttempts: RETRY_MAX_ATTEMPTS,
      nextAttemptAt: null,
      outcome,
    });
  }

  function scheduleWait(missingIds: number[], attempt: number, myGeneration: number) {
    clearTimer();
    setState({
      phase: "waiting",
      missingIds,
      attempt,
      maxAttempts: RETRY_MAX_ATTEMPTS,
      nextAttemptAt: deps.now() + RETRY_INTERVAL_MS,
      outcome: null,
    });
    timerHandle = deps.setTimeout(() => {
      timerHandle = null;
      if (myGeneration !== generation) {
        return;
      }
      fireRound(missingIds, attempt, myGeneration);
    }, RETRY_INTERVAL_MS);
  }

  function fireRound(missingIds: number[], attempt: number, myGeneration: number) {
    if (deps.isScanning()) {
      finishDone(missingIds, attempt, "cancelled");
      return;
    }
    setState({
      phase: "pinging",
      missingIds,
      attempt,
      maxAttempts: RETRY_MAX_ATTEMPTS,
      nextAttemptAt: null,
      outcome: null,
    });
    void runRound(missingIds, attempt, myGeneration);
  }

  async function runRound(missingIds: number[], attempt: number, myGeneration: number) {
    let remaining = missingIds;

    for (const id of missingIds) {
      if (myGeneration !== generation) {
        return;
      }
      if (deps.isScanning()) {
        finishDone(remaining, attempt, "cancelled");
        return;
      }

      let device: DeviceDto | null = null;
      try {
        device = await deps.ping(id);
      } catch {
        device = null;
      }

      if (myGeneration !== generation) {
        return;
      }

      const found = device !== null;
      if (found && device) {
        remaining = remaining.filter((existing) => existing !== id);
        deps.onFound(device);
      }
      deps.onLog({ id, found, attempt });
    }

    if (myGeneration !== generation) {
      return;
    }

    if (remaining.length === 0) {
      finishDone(remaining, attempt, "all-found");
    } else if (attempt < RETRY_MAX_ATTEMPTS) {
      scheduleWait(remaining, attempt + 1, myGeneration);
    } else {
      finishDone(remaining, attempt, "exhausted");
    }
  }

  return {
    start(missingIds) {
      if (missingIds.length === 0) {
        return;
      }
      generation += 1;
      const myGeneration = generation;
      clearTimer();
      scheduleWait(
        [...missingIds].sort((a, b) => a - b),
        1,
        myGeneration,
      );
    },

    cancel() {
      if (state.phase === "idle" || state.phase === "done") {
        return;
      }
      generation += 1;
      clearTimer();
      finishDone(state.missingIds, state.attempt, "cancelled");
    },

    retryNow() {
      if (state.phase !== "waiting") {
        return;
      }
      clearTimer();
      fireRound(state.missingIds, state.attempt, generation);
    },

    getState() {
      return state;
    },
  };
}
