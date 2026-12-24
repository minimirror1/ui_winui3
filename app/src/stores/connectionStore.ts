import { create } from "zustand";
import { troubleshootToastAction } from "@/components/troubleshootToastAction";
import i18n from "@/i18n";
import { describeBackendError, type BackendErrorDescription } from "@/ipc/backendErrors";
import {
  listSerialPorts,
  serialConnect,
  serialDisconnect,
  serialPortDescriptions,
  serialStatus,
} from "@/ipc/serial";
import { LINK_LOST_LINK } from "@/manual/troubleshootingLinks";
import { useToastStore } from "@/stores/toastStore";
import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";
import type { SerialConnectRequest } from "@/ipc/SerialConnectRequest";

const INITIAL_STATUS: SerialConnectionStatus = {
  connected: false,
  port: null,
  baudRate: null,
  virtualMode: false,
};

/** A failed connect/disconnect, classified by `describeBackendError` (raw text kept in `detail`). */
export type ConnectError = BackendErrorDescription & { operation: "connect" | "disconnect" };

export type ConnectArgs = SerialConnectRequest;
export type LinkKind = SerialConnectRequest["linkKind"];

interface ConnectionData {
  ports: string[];
  /** USB descriptions by port name; a port without one is absent. */
  portDescriptions: Record<string, string>;
  status: SerialConnectionStatus;
  connecting: boolean;
  error: ConnectError | null;
  /** The last `connect()` call's arguments — what `retryConnect()` reuses. */
  lastConnect: ConnectArgs | null;
  baudRate: number;
  /**
   * The link went down because the user pressed 연결 해제 (`disconnect()`), not because the device
   * dropped — `useStatusAnnouncements` reads it to say 「연결을 해제했습니다」 instead of "lost".
   * Cleared by any other connected→disconnected change and by the next successful connect.
   */
  userDisconnect: boolean;
}

function toConnectError(err: unknown, operation: ConnectError["operation"]): ConnectError {
  const raw = err instanceof Error ? err.message : String(err);
  return { ...describeBackendError(raw), operation };
}

interface ConnectionState extends ConnectionData {
  refreshPorts: () => Promise<string[]>;
  refreshStatus: () => Promise<SerialConnectionStatus | null>;
  connect: (
    port: string,
    baudRate: number,
    virtualMode: boolean,
    linkKind: LinkKind,
  ) => Promise<SerialConnectionStatus | null>;
  /** Re-runs the last `connect()` with the same port/baud/virtual/link-kind settings. */
  retryConnect: () => Promise<SerialConnectionStatus | null>;
  /** E.g. the user picked a different port — the old failure no longer describes it. */
  clearError: () => void;
  disconnect: () => Promise<SerialConnectionStatus | null>;
  setBaudRate: (rate: number) => void;
  /** `serial://connection-changed` — see `useConnectionEvents`. */
  applyConnectionChanged: (status: SerialConnectionStatus) => void;
  /** `serial://board-state`: only the board's answer is taken, and only for the open port. */
  applyBoardState: (checked: SerialConnectionStatus) => void;
}

/** For tests: `useConnectionStore.setState(connectionInitialState)` between cases. */
export const connectionInitialState: ConnectionData = {
  ports: [],
  portDescriptions: {},
  status: INITIAL_STATUS,
  connecting: false,
  error: null,
  lastConnect: null,
  baudRate: 115_200,
  userDisconnect: false,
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
    set(wasConnected && !status.connected ? { status, userDisconnect: false } : { status });
    // The event only fires when the status-poll sweep finds the peer gone (Issue #7) — a
    // user-initiated disconnect updates `status` straight from this store's own `disconnect()`
    // return value instead, so this is always the unexpected case the toast is for.
    if (wasConnected && !status.connected) {
      useToastStore.getState().show(i18n.t("Connection_Lost_Toast"), {
        variant: "warning",
        action: troubleshootToastAction(LINK_LOST_LINK),
      });
    }
  },

  applyBoardState: ({ port, boardResponding }) => {
    const { status } = get();
    if (status.connected && status.port === port && status.boardResponding !== boardResponding) {
      set({ status: { ...status, boardResponding } });
    }
  },

  refreshPorts: async () => {
    try {
      const names = await listSerialPorts();
      set({ ports: names });
      // Extra labelling only, so it is not waited for and may fail on its own.
      void (async () => {
        const portDescriptions = await serialPortDescriptions();
        set({ portDescriptions: portDescriptions ?? {} });
      })().catch(() => undefined);
      return names;
    } catch {
      set({ ports: [] });
      return [];
    }
  },

  refreshStatus: async () => {
    try {
      const next = await serialStatus();
      set(get().status.connected && !next.connected ? { status: next, userDisconnect: false } : { status: next });
      return next;
    } catch {
      return null;
    }
  },

  connect: async (port, baudRate, virtualMode, linkKind) => {
    // The previous failure stays up while retrying (its buttons show busy) and is cleared only by
    // a success or replaced by the new failure.
    set({ connecting: true, lastConnect: { port, baudRate, virtualMode, linkKind } });
    try {
      const next = await serialConnect({ port, baudRate, virtualMode, linkKind });
      set({ status: next, error: null, userDisconnect: false });
      return next;
    } catch (err) {
      set({ error: toConnectError(err, "connect") });
      return null;
    } finally {
      set({ connecting: false });
    }
  },

  retryConnect: async () => {
    const last = get().lastConnect;
    return last ? get().connect(last.port, last.baudRate, last.virtualMode, last.linkKind) : null;
  },

  clearError: () => set({ error: null }),

  disconnect: async () => {
    set({ error: null, connecting: true });
    try {
      const next = await serialDisconnect();
      set({ status: next, userDisconnect: !next.connected });
      return next;
    } catch (err) {
      set({ error: toConnectError(err, "disconnect") });
      return null;
    } finally {
      set({ connecting: false });
    }
  },
}));
