import { useConnectionStore } from "@/stores/connectionStore";

/**
 * Thin wrapper over `stores/connectionStore.ts` — port list, live status, and
 * connect/disconnect — kept as its own hook so `shell/ConnectionPopover.tsx` (and any other
 * caller) does not import the store directly. Baud rate and virtual-mode toggling stay local to
 * each caller.
 */
export function useSerialConnection() {
  const ports = useConnectionStore((state) => state.ports);
  const status = useConnectionStore((state) => state.status);
  const connecting = useConnectionStore((state) => state.connecting);
  const error = useConnectionStore((state) => state.error);
  const refreshPorts = useConnectionStore((state) => state.refreshPorts);
  const refreshStatus = useConnectionStore((state) => state.refreshStatus);
  const connect = useConnectionStore((state) => state.connect);
  const disconnect = useConnectionStore((state) => state.disconnect);

  return { ports, status, connecting, error, refreshPorts, refreshStatus, connect, disconnect };
}
