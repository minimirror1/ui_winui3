import { useCallback, useState } from "react";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

const INITIAL_STATUS: SerialConnectionStatus = {
  connected: false,
  port: null,
  baudRate: null,
  virtualMode: false,
};

/**
 * Shared serial-connection plumbing behind `shell/ConnectionPopover.tsx` — port list, live
 * status, and connect/disconnect — one call each, so a second connection surface alongside
 * `routes/settings/ConnectionSection.tsx` can't drift from what `list_serial_ports`/`serial_connect`
 * actually return. Baud rate and virtual-mode toggling stay local to each caller.
 */
export function useSerialConnection() {
  const [ports, setPorts] = useState<string[]>([]);
  const [status, setStatus] = useState<SerialConnectionStatus>(INITIAL_STATUS);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshPorts = useCallback(async (): Promise<string[]> => {
    try {
      const names = await listSerialPorts();
      setPorts(names);
      return names;
    } catch {
      setPorts([]);
      return [];
    }
  }, []);

  const refreshStatus = useCallback(async (): Promise<SerialConnectionStatus | null> => {
    try {
      const next = await serialStatus();
      setStatus(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const connect = useCallback(async (port: string, baudRate: number, virtualMode: boolean) => {
    setError(null);
    setConnecting(true);
    try {
      const next = await serialConnect({ port, baudRate, virtualMode });
      setStatus(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    setError(null);
    setConnecting(true);
    try {
      const next = await serialDisconnect();
      setStatus(next);
      return next;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setConnecting(false);
    }
  }, []);

  return { ports, status, connecting, error, refreshPorts, refreshStatus, connect, disconnect };
}
