import { create } from "zustand";
import { logUiAction } from "@/ipc/opLog";

/** How long one unlock of the dashboard cards' Play/Pause/Stop lasts; every card command refills it. */
export const DASHBOARD_UNLOCK_SECONDS = 60;

interface DashboardLockState {
  /** `true` at every app start — the unlocked state is deliberately never persisted. */
  locked: boolean;
  /** `Date.now()`-based end of the unlock window, `null` while locked. Expiry is judged by this only. */
  unlockDeadlineMs: number | null;
  /** Display only; refreshed by `tick()`. */
  secondsRemaining: number;
  /** +1 whenever a locked card button / Space is pressed — `DashboardLockButton` pulses on it. */
  attentionSeq: number;
  unlock: () => void;
  /** `auto`: the app locks by itself (expiry, leaving the dashboard), not a press of the toggle. */
  lock: (auto?: boolean) => void;
  /** A card command went out: push the deadline back to the full window. No-op while locked. */
  touch: () => void;
  /** Once a second while unlocked: refresh `secondsRemaining`, or lock once the deadline has passed. */
  tick: () => void;
  requestAttention: () => void;
}

const fullWindow = () => ({
  unlockDeadlineMs: Date.now() + DASHBOARD_UNLOCK_SECONDS * 1000,
  secondsRemaining: DASHBOARD_UNLOCK_SECONDS,
});

/**
 * Guards the dashboard cards' Play/Pause/Stop (and the Space shortcut) against stray presses. The
 * authoritative check is in `deviceStore.withMotionPending`; stop-all and the device detail page
 * never go through it, so they work whatever this store says.
 */
export const useDashboardLockStore = create<DashboardLockState>((set, get) => ({
  locked: true,
  unlockDeadlineMs: null,
  secondsRemaining: 0,
  attentionSeq: 0,
  unlock: () => {
    if (get().locked) void logUiAction("ui.dashboard.unlock");
    set({ locked: false, ...fullWindow() });
  },
  lock: (auto) => {
    if (!get().locked) void logUiAction("ui.dashboard.lock", undefined, auto ? "auto" : undefined);
    set({ locked: true, unlockDeadlineMs: null, secondsRemaining: 0 });
  },
  touch: () => {
    if (!get().locked) set(fullWindow());
  },
  tick: () => {
    const { locked, unlockDeadlineMs, lock } = get();
    if (locked || unlockDeadlineMs === null) return;
    const remaining = Math.ceil((unlockDeadlineMs - Date.now()) / 1000);
    if (remaining <= 0) lock(true);
    else set({ secondsRemaining: remaining });
  },
  requestAttention: () => set((state) => ({ attentionSeq: state.attentionSeq + 1 })),
}));

/**
 * Whether a card command must be refused right now. Settles an expired deadline first, so a press
 * landing before a throttled or suspended one-second ticker catches up is still refused.
 */
export function isDashboardLocked(): boolean {
  useDashboardLockStore.getState().tick();
  return useDashboardLockStore.getState().locked;
}
