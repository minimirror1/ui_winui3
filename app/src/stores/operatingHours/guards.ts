import type { OpsDeviceReadError } from "@/routes/operating-hours/opsErrorKey";
import { emptyDeviceDays } from "./rows";
import type { OpsDeviceStatusBadge } from "./types";

// The counters below are module-level on purpose: one instance shared by every slice, kept out of
// the store state (nothing renders them, and `reset()` must not rewind them). Other modules move
// them only through the functions here.

/**
 * Numbers every `loadCurrentDevice` call, and moves on whenever the pane lets go of the device it
 * was reading — a device change, a page reset. An answer whose number is no longer the latest
 * belongs to a read the pane has already left behind and is dropped, so one device's schedule is
 * never shown under another's ID. Kept out of the state: nothing renders it, and `reset()` must
 * not rewind it or an old answer could match a new read's number.
 */
let deviceReadSeq = 0;

/**
 * Moves on with every `reset()` — the page unmounting — and never goes back. An async action takes
 * its value when it starts and checks it after each await: once it has moved, the page that started
 * the action is gone, so the answer is dropped without a `set()` and without the read-back of the
 * current device that a send normally ends with — no device traffic after the operator has left.
 * Kept out of the state for the same reason as `deviceReadSeq`. `applyBatchProgress` has no check:
 * it is driven by `ops://batch-progress` events, not by an await, and the page stops listening
 * when it unmounts. A batch the backend is still running when the page is opened again does reach
 * the new page's listener and moves `batchDone`/`batchTotal`, but nothing shows them then:
 * `isBatchInProgress` stays `false` in the fresh state.
 */
let storeEpoch = 0;

/**
 * Numbers every `loadFromServer` call: only the latest one started may write its answer, so an
 * older, slower load cannot land over a newer one. Never rewound, like `deviceReadSeq`.
 */
let serverLoadSeq = 0;

/** Starts a device read (or drops the one in flight): the new latest `deviceReadSeq`. */
export function nextDeviceReadSeq(): number {
  return (deviceReadSeq += 1);
}

/** Whether `seq` is still the latest device read (see `deviceReadSeq`). */
export function isLatestDeviceRead(seq: number): boolean {
  return seq === deviceReadSeq;
}

/** Starts a server load: the new latest `serverLoadSeq`. */
export function nextServerLoadSeq(): number {
  return (serverLoadSeq += 1);
}

/** Whether `seq` is still the latest server load (see `serverLoadSeq`). */
export function isLatestServerLoad(seq: number): boolean {
  return seq === serverLoadSeq;
}

/** What `reset()` does to the counters: the page is gone, and so is any device read in flight. */
export function leaveStore(): void {
  storeEpoch += 1;
  deviceReadSeq += 1;
}

/** A check for the action that calls it: whether `reset()` has run since then (see `storeEpoch`). */
export function leftSince(): () => boolean {
  const epoch = storeEpoch;
  return () => epoch !== storeEpoch;
}

/**
 * What the pane holds about a device — rows, badge, read status, timestamp — once another device
 * is selected: none of it is about the new one, and a read of the previous one still in flight
 * must not fill it in. Moves `deviceReadSeq` on, which is what drops that read.
 */
export function forgetDeviceRead() {
  deviceReadSeq += 1;
  return {
    deviceReading: false,
    deviceDays: emptyDeviceDays(),
    deviceStatusBadge: "idle" as OpsDeviceStatusBadge,
    deviceStatusMessage: "",
    deviceReadError: null as OpsDeviceReadError | null,
    deviceReadAt: null as number | null,
  };
}
