import { useTauriEvent } from "@/lib/useTauriEvent";
import { SERIAL_BOARD_STATE_EVENT, SERIAL_CONNECTION_CHANGED_EVENT } from "@/ipc/events";
import { useConnectionStore } from "@/stores/connectionStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

/**
 * Subscribes the app shell to `serial://connection-changed` — emitted by the Rust-side
 * status-poll sweep when it finds the serial peer gone (Issue #7: ACC kept showing "connected"
 * after the pty peer died because nothing told the frontend). Installed once from `App.tsx`,
 * same as `useTrafficEvents`/`useGlobalErrorHooks`.
 */
export function useConnectionEvents() {
  useTauriEvent<SerialConnectionStatus>(SERIAL_CONNECTION_CHANGED_EVENT, (payload) => {
    useConnectionStore.getState().applyConnectionChanged(payload);
  });
  useTauriEvent<SerialConnectionStatus>(SERIAL_BOARD_STATE_EVENT, (payload) => {
    useConnectionStore.getState().applyBoardState(payload);
  });
}
