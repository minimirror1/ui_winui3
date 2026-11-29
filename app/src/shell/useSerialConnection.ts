import { useConnectionStore } from "@/stores/connectionStore";

/**
 * Thin wrapper over `stores/connectionStore.ts` — port list, live status, baud rate, and
 * connect/disconnect — kept as its own hook so `shell/ConnectionPanel.tsx` (and any other
 * caller) does not import the store directly. Virtual-mode toggling stays local to each caller.
 */
export function useSerialConnection() {
  const ports = useConnectionStore((state) => state.ports);
  const status = useConnectionStore((state) => state.status);
  const connecting = useConnectionStore((state) => state.connecting);
  const error = useConnectionStore((state) => state.error);
  const baudRate = useConnectionStore((state) => state.baudRate);
  const refreshPorts = useConnectionStore((state) => state.refreshPorts);
  const refreshStatus = useConnectionStore((state) => state.refreshStatus);
  const connect = useConnectionStore((state) => state.connect);
  const disconnect = useConnectionStore((state) => state.disconnect);
  const clearError = useConnectionStore((state) => state.clearError);
  const setBaudRate = useConnectionStore((state) => state.setBaudRate);

  return {
    ports,
    status,
    connecting,
    error,
    baudRate,
    refreshPorts,
    refreshStatus,
    connect,
    disconnect,
    clearError,
    setBaudRate,
  };
}
