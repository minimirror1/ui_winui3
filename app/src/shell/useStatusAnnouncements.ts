import { useEffect } from "react";
import i18n from "@/i18n";
import { useConnectionStore } from "@/stores/connectionStore";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { useTrafficStore } from "@/stores/trafficStore";
import { announce } from "./announcer";
import { connectedText } from "./connectFeedback";
import { connectErrorHint, connectErrorTitle } from "./connectErrorText";

/** A state that flips back within this window is announced as its final value only (or not at all). */
export const ANNOUNCE_COALESCE_MS = 1500;

interface Watchable<T> {
  getState: () => T;
  subscribe: (listener: (state: T) => void) => () => void;
}

/** Stable per-object number, for "a new failure / a new finished transfer" without a counter in the store. */
const ids = new WeakMap<object, number>();
let nextId = 0;
function objectId(value: object): number {
  let id = ids.get(value);
  if (id === undefined) {
    id = nextId++;
    ids.set(value, id);
  }
  return id;
}

/**
 * Announces `describe(settled, final)` when `toKey` — a string naming the *semantic* state — has
 * settled on a new value for `ANNOUNCE_COALESCE_MS`. Store updates that leave the key unchanged
 * (port-list polls, traffic ticks, progress events, `status` re-set to an equal value) neither
 * announce nor restart the window. The key at subscribe time is the baseline, so mounting is silent.
 */
function watch<T>(
  store: Watchable<T>,
  toKey: (state: T) => string,
  describe: (from: string, to: string, state: T) => string | null,
): () => void {
  let settled = toKey(store.getState());
  let seen = settled;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = store.subscribe((state) => {
    const key = toKey(state);
    if (key === seen) {
      return;
    }
    seen = key;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (seen === settled) {
        return;
      }
      const message = describe(settled, seen, store.getState());
      settled = seen;
      if (message) {
        announce(message);
      }
    }, ANNOUNCE_COALESCE_MS);
  });
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}

type ConnectionState = ReturnType<typeof useConnectionStore.getState>;
type TrafficState = ReturnType<typeof useTrafficStore.getState>;
type TimeSyncState = ReturnType<typeof useTimeSyncStore.getState>;
type MotionState = ReturnType<typeof useMotionTransferStore.getState>;

function serialKey({ status, error }: ConnectionState): string {
  if (status.connected) {
    return `connected:${status.port ?? ""}`;
  }
  // A retry that fails again is a new event: each failed connect() stores a fresh error object.
  return error?.operation === "connect" ? `failed:${objectId(error)}` : "disconnected";
}

function serialMessage(from: string, to: string, state: ConnectionState): string | null {
  const t = i18n.t.bind(i18n);
  // failed → disconnected is the error being cleared (another port picked), not a lost link.
  if (to === "disconnected" && !from.startsWith("connected:")) {
    return null;
  }
  if (to.startsWith("connected:")) {
    // Same text as `announceConnected`'s toast (`status.port || requestedPort`), so dedupe catches it.
    return connectedText(state.status, state.status.port || state.lastConnect?.port || "");
  }
  if (to.startsWith("failed:") && state.error) {
    return `${connectErrorTitle(state.error, state.lastConnect, t)} ${connectErrorHint(state.error, t)}`;
  }
  return t(state.userDisconnect ? "Connection_Disconnected_Announce" : "Connection_Lost_Toast");
}

/**
 * `serverOnline` starts `false` before any request has been made, which is "unknown", not
 * "offline" — so the first time it turns online is silent, and only a later drop / return speaks.
 */
function serverWatcher(): (state: TrafficState) => string {
  let everOnline = false;
  return ({ serverOnline }) => {
    everOnline ||= serverOnline;
    return serverOnline ? "online" : everOnline ? "offline" : "unknown";
  };
}

function serverMessage(from: string, to: string): string | null {
  if (to === "offline") {
    return i18n.t("Announce_ServerOffline");
  }
  return from === "offline" && to === "online" ? i18n.t("Announce_ServerReconnected") : null;
}

/** "Never synced, no error yet" (startup) is neither ok nor failed. */
function timeSyncKey({ status }: TimeSyncState): string {
  return status.isSynchronized ? "ok" : status.lastError ? "failed" : "unknown";
}

function timeSyncMessage(from: string, to: string): string | null {
  if (from === "ok" && to === "failed") {
    return i18n.t("Announce_TimeSyncFailed");
  }
  return from === "failed" && to === "ok" ? i18n.t("Announce_TimeSyncRestored") : null;
}

/** Progress events only touch `active.latest`, which is not part of the key. */
function motionKey({ active, pushPrompt, lastFinished }: MotionState): string {
  if (active) {
    return `active:${active.deviceId}:${active.direction}:${active.name}:${active.startedAt}`;
  }
  if (pushPrompt) {
    return `asking:${objectId(pushPrompt)}`;
  }
  return lastFinished ? `done:${objectId(lastFinished)}` : "idle";
}

const MOTION_DONE_KEYS = {
  ok: "MotionIndicator_Finished",
  failed: "MotionIndicator_Failed",
  cancelled: "MotionIndicator_Cancelled",
} as const;

function motionMessage(_from: string, _to: string, { active, pushPrompt, lastFinished }: MotionState): string | null {
  if (active) {
    const key = active.direction === "pull" ? "MotionIndicator_ReceiveStarted" : "MotionIndicator_SendStarted";
    return i18n.t(key, { name: active.name });
  }
  if (pushPrompt) {
    return i18n.t("MotionIndicator_NeedsChoice", { name: pushPrompt.name });
  }
  return lastFinished ? i18n.t(MOTION_DONE_KEYS[lastFinished.outcome], { name: lastFinished.name }) : null;
}

/**
 * Screen-reader announcements for the status bar (mounted once in `AppShell`, read out by
 * `StatusAnnouncer`): serial link, server online/offline, time sync ok⇄failed, motion transfer
 * start/finish. Transitions only, coalesced over `ANNOUNCE_COALESCE_MS`; traffic RX/TX activity is
 * never announced. Events that also toast use the toast's own text, so `announce()` drops them.
 */
export function useStatusAnnouncements(): void {
  useEffect(() => {
    const stops = [
      watch(useConnectionStore, serialKey, serialMessage),
      watch(useTrafficStore, serverWatcher(), serverMessage),
      watch(useTimeSyncStore, timeSyncKey, timeSyncMessage),
      watch(useMotionTransferStore, motionKey, motionMessage),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
}
