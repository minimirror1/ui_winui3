import { create } from "zustand";
import type { BackendTrafficStatusDto } from "@/ipc/BackendTrafficStatusDto";
import type { TrafficDirectionDto } from "@/ipc/TrafficDirectionDto";

/**
 * How long a serial RX/TX dot stays lit after its own last entry. Longer than legacy
 * `SerialTrafficIndicatorState.ActivityWindow` (180ms): the dot now lights instantly and fades over
 * ~350ms after this window, and 180ms read as a barely visible flicker.
 */
const SERIAL_ACTIVITY_WINDOW_MS = 300;

/** Rust `BackendTrafficState`'s uplink/downlink `ACTIVITY_WINDOW` (`crates/acc-backend/src/traffic.rs`). */
const SERVER_ACTIVITY_WINDOW_MS = 300;

interface TrafficState {
  serialRxActive: boolean;
  serialTxActive: boolean;
  serverOnline: boolean;
  serverUplinkActive: boolean;
  serverDownlinkActive: boolean;
  pulseSerial: (direction: TrafficDirectionDto) => void;
  applyServerStatus: (
    status: Pick<BackendTrafficStatusDto, "isServerOnline" | "isUplinkActive" | "isDownlinkActive">,
  ) => void;
}

let rxTimer: ReturnType<typeof setTimeout> | undefined;
let txTimer: ReturnType<typeof setTimeout> | undefined;
let uplinkTimer: ReturnType<typeof setTimeout> | undefined;
let downlinkTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Mirrors `MainWindow`'s two traffic-dot stacks (`MainWindow.xaml:167-242`,
 * `SerialTrafficIndicatorState`/`BackendTrafficState`). `shell/ServerChip.tsx` subscribes via
 * `useTrafficEvents`, which calls `pulseSerial`/`applyServerStatus` for the Tauri events
 * `serial://traffic` and `backend://traffic-changed`.
 *
 * `pulseSerial` tracks RX and TX independently, each with its own `SERIAL_ACTIVITY_WINDOW_MS`
 * decay timeout restarted by every entry (`ActivityDot` does the visual fade-out).
 *
 * `applyServerStatus` decays uplink/downlink locally too: Rust only emits
 * `backend://traffic-changed` when a new traffic entry arrives, so the last status after a
 * response still says `isUplinkActive`/`isDownlinkActive: true` and no later event clears it.
 * A `true` flag (re)starts that direction's `SERVER_ACTIVITY_WINDOW_MS` timer; a `false` flag
 * clears it immediately. `isServerOnline` is passed straight through (Rust's 5-minute window).
 */
export const useTrafficStore = create<TrafficState>((set) => ({
  serialRxActive: false,
  serialTxActive: false,
  serverOnline: false,
  serverUplinkActive: false,
  serverDownlinkActive: false,
  pulseSerial: (direction) => {
    if (direction === "rx") {
      clearTimeout(rxTimer);
      set({ serialRxActive: true });
      rxTimer = setTimeout(() => set({ serialRxActive: false }), SERIAL_ACTIVITY_WINDOW_MS);
      return;
    }

    clearTimeout(txTimer);
    set({ serialTxActive: true });
    txTimer = setTimeout(() => set({ serialTxActive: false }), SERIAL_ACTIVITY_WINDOW_MS);
  },
  applyServerStatus: ({ isServerOnline, isUplinkActive, isDownlinkActive }) => {
    clearTimeout(uplinkTimer);
    clearTimeout(downlinkTimer);
    if (isUplinkActive) {
      uplinkTimer = setTimeout(() => set({ serverUplinkActive: false }), SERVER_ACTIVITY_WINDOW_MS);
    }
    if (isDownlinkActive) {
      downlinkTimer = setTimeout(() => set({ serverDownlinkActive: false }), SERVER_ACTIVITY_WINDOW_MS);
    }
    set({
      serverOnline: isServerOnline,
      serverUplinkActive: isUplinkActive,
      serverDownlinkActive: isDownlinkActive,
    });
  },
}));
