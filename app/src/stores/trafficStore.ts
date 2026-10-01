import { create } from "zustand";

/** Activity window: matches `acc-backend`'s traffic tap (`docs/architecture.md` §5, 300ms). */
const ACTIVITY_WINDOW_MS = 300;

interface TrafficState {
  serialActive: boolean;
  serverActive: boolean;
  pulseSerial: () => void;
  pulseServer: () => void;
}

let serialTimer: ReturnType<typeof setTimeout> | undefined;
let serverTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Replaces `MainWindow`'s 16ms `DispatcherTimer` snapshot loop: each event flips a flag on, and a
 * single decay timeout flips it back off, with the CSS transition doing the fade (see
 * `RailIndicators.tsx`). Real emitters (`serial://traffic`, `backend://traffic-changed`) land
 * once `acc-xbee`/`acc-backend` are wired into Tauri commands; until then nothing calls `pulse*`.
 */
export const useTrafficStore = create<TrafficState>((set) => ({
  serialActive: false,
  serverActive: false,
  pulseSerial: () => {
    clearTimeout(serialTimer);
    set({ serialActive: true });
    serialTimer = setTimeout(() => set({ serialActive: false }), ACTIVITY_WINDOW_MS);
  },
  pulseServer: () => {
    clearTimeout(serverTimer);
    set({ serverActive: true });
    serverTimer = setTimeout(() => set({ serverActive: false }), ACTIVITY_WINDOW_MS);
  },
}));
