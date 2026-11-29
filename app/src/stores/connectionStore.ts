import { create } from "zustand";
import i18n from "@/i18n";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import { useToastStore } from "@/stores/toastStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

const INITIAL_STATUS: SerialConnectionStatus = {
  connected: false,
  port: null,
  baudRate: null,
  virtualMode: false,
};

interface ConnectionData {
  ports: string[];
  status: SerialConnectionStatus;
  connecting: boolean;
  error: string | null;
  baudRate: number;
}

interface ConnectionState extends ConnectionData {
  refreshPorts: () => Promise<string[]>;
  refreshStatus: () => Promise<SerialConnectionStatus | null>;
  connect: (
    port: string,
    baudRate: number,
    virtualMode: boolean,
  ) => Promise<SerialConnectionStatus | null>;
  disconnect: () => Promise<SerialConnectionStatus | null>;
  setBaudRate: (rate: number) => void;
  /** `serial://connection-changed` — see `useConnectionEvents`. */
  applyConnectionChanged: (status: SerialConnectionStatus) => void;
}

/** For tests: `useConnectionStore.setState(connectionInitialState)` between cases. */
export const connectionInitialState: ConnectionData = {
  ports: [],
  status: INITIAL_STATUS,
  connecting: false,
  error: null,
  baudRate: 115_200,
};

/**
 * Shared serial-connection state behind `shell/ConnectionPanel.tsx` and
 * `routes/settings/ConnectionSection.tsx` (`docs/architecture.md` §4.2) — one `status`/`ports`
 * pair so a connection made on one surface shows up on the other without waiting for its next
 * poll. Previously each surface held its own copy via `shell/useSerialConnection.ts`, which is
 * now a thin wrapper over this store (Phase 14a's known gap, `docs/migration-status.md` §7).
 * `baudRate` lives here too (picking the Settings page's select back up after the Connect
 * surface moved to `ConnectionPanel`) so both screens read/write the same value; auto-connect and
 * virtual-mode toggling stay local to each caller — this store only covers what both screens
 * render identically.
 */
export const useConnectionStore = create<ConnectionState>((set, get) => ({
  ...connectionInitialState,

  setBaudRate: (rate) => set({ baudRate: rate }),

  applyConnectionChanged: (status) => {
    const wasConnected = get().status.connected;
    set({ status });
    // The event only fires when the status-poll sweep finds the peer gone (Issue #7) — a
    // user-initiated disconnect updates `status` straight from this store's own `disconnect()`
    // return value instead, so this is always the unexpected case the toast is for.
    if (wasConnected && !status.connected) {
      useToastStore.getState().show(i18n.t("Connection_Lost_Toast"), { variant: "warning" });
    }
  },

  refreshPorts: async () => {
    try {
      const names = await listSerialPorts();
      set({ ports: names });
      return names;
    } catch {
      set({ ports: [] });
      return [];
    }
  },

  refreshStatus: async () => {
    try {
      const next = await serialStatus();
      set({ status: next });
      return next;
    } catch {
      return null;
    }
  },

  connect: async (port, baudRate, virtualMode) => {
    set({ error: null, connecting: true });
    try {
      const next = await serialConnect({ port, baudRate, virtualMode });
      set({ status: next });
      return next;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      set({ connecting: false });
    }
  },

  disconnect: async () => {
    set({ error: null, connecting: true });
    try {
      const next = await serialDisconnect();
      set({ status: next });
      return next;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      set({ connecting: false });
    }
  },
}));
