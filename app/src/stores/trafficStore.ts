import { create } from "zustand";
import type { BackendTrafficStatusDto } from "@/ipc/BackendTrafficStatusDto";
import type { TrafficDirectionDto } from "@/ipc/TrafficDirectionDto";

/** `SerialTrafficIndicatorState.ActivityWindow` — RX and TX each stay active for 180ms since their own last entry. */
const SERIAL_ACTIVITY_WINDOW_MS = 180;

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

/**
 * Mirrors `MainWindow`'s two traffic-dot stacks (`MainWindow.xaml:167-242`,
 * `SerialTrafficIndicatorState`/`BackendTrafficState`). `shell/ServerChip.tsx` subscribes via
 * `useTrafficEvents`, which calls `pulseSerial`/`applyServerStatus` for the Tauri events
 * `serial://traffic` and `backend://traffic-changed`.
 *
 * `pulseSerial` tracks RX and TX independently, each with its own 180ms decay timeout (the CSS
 * `transition-colors` on each `ActivityDot` does the visual fade), matching
 * `SerialTrafficIndicatorState.ActivityWindow`.
 *
 * `applyServerStatus` writes the three server flags straight through with no local timer: Rust
 * already applies `BackendTrafficState`'s 300ms (`isUplinkActive`/`isDownlinkActive`) and 5-minute
 * (`isServerOnline`) windows (`crates/acc-backend/src/traffic.rs`), and WinUI's own indicator
 * timer likewise just freezes the dots once traffic stops rather than decaying them locally
 * (`ServerTrafficIndicatorTimer_Tick` stops the timer once neither link is active).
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
    set({
      serverOnline: isServerOnline,
      serverUplinkActive: isUplinkActive,
      serverDownlinkActive: isDownlinkActive,
    });
  },
}));
