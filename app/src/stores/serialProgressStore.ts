import { create } from "zustand";
import type { SerialTransferProgressPayload } from "@/ipc/SerialTransferProgressPayload";
import { transferPercent } from "@/routes/device-detail/MotionTab/transferProgress";

/** An exchange that is over sooner than this never shows. */
export const SHOW_AFTER_MS = 400;
/** How long a row says how it ended before it goes. A failure stays long enough to be noticed. */
export const DONE_SHOWN_MS = 1_500;
export const FAILED_SHOWN_MS = 4_000;

/** What the packets are for; the i18n key is `SerialProgress_Op_<operation>`. */
export type SerialOperation =
  | "MotionSend"
  | "MotionReceive"
  | "FileList"
  | "FileRead"
  | "FileSave"
  | "FileVerify"
  | "Motors"
  | "Send"
  | "Receive";

export type TransferOutcome = "ok" | "failed" | "cancelled";

/** One row of the sidebar's progress area. */
export interface SerialTransfer {
  /** Tells one transfer from the next in the same slot. */
  id: number;
  operation: SerialOperation;
  direction: "tx" | "rx";
  deviceId: number;
  /** Motion transfers only. */
  fileName: string | null;
  unit: "packets" | "bytes";
  done: number;
  /** `null`: not known (a motion pull, until its last chunk). */
  total: number | null;
  /** `null` while it runs. */
  outcome: TransferOutcome | null;
  visible: boolean;
}

/** The transfer as it runs, without the parts this store decides. */
export type RunningTransfer = Omit<SerialTransfer, "outcome" | "visible">;

/** The one port carries one exchange at a time, and a motion transfer is many of them: two rows at most. */
type Slot = "motion" | "exchange";

interface SerialProgressState {
  motion: SerialTransfer | null;
  exchange: SerialTransfer | null;
  /** One `serial://transfer-progress` event. */
  applyExchange: (payload: SerialTransferProgressPayload) => void;
  /** Where the motion transfer has got to. Always shown at once: it is never short. */
  showMotion: (transfer: RunningTransfer) => void;
  /** `null`: nothing to say about how it ended. */
  endMotion: (outcome: TransferOutcome | null) => void;
  reset: () => void;
}

const OPERATIONS: Record<string, SerialOperation | undefined> = {
  GET_FILES: "FileList",
  GET_FILE: "FileRead",
  READ_FILE_CHUNK: "FileRead",
  SAVE_FILE: "FileSave",
  VERIFY_FILE: "FileVerify",
  GET_MOTORS: "Motors",
};

/**
 * 0–100, or `null` for "running, no idea how far". Packets are counted as they are sent, before the
 * device has confirmed any, so an exchange only reads 100 once it was answered.
 */
export function progressPercent({ done, total, unit, outcome }: SerialTransfer): number | null {
  if (outcome === "ok") {
    return 100;
  }
  if (total === null || total <= 0) {
    return outcome === null ? null : 0;
  }
  const percent = Math.round(transferPercent(done, total));
  return unit === "packets" ? Math.min(percent, 99) : percent;
}

export const useSerialProgressStore = create<SerialProgressState>((set, get) => {
  const timers: Partial<Record<Slot, ReturnType<typeof setTimeout>>> = {};

  /** The slot's one timer: show a transfer that has lasted, or drop one that has ended. */
  function later(slot: Slot, ms: number, run: () => void) {
    clearTimeout(timers[slot]);
    timers[slot] = setTimeout(run, ms);
  }

  function put(slot: Slot, transfer: SerialTransfer | null) {
    set({ [slot]: transfer });
  }

  function end(slot: Slot, transfer: SerialTransfer, outcome: TransferOutcome) {
    if (!transfer.visible) {
      clearTimeout(timers[slot]);
      put(slot, null);
      return;
    }
    put(slot, { ...transfer, outcome });
    later(slot, outcome === "failed" ? FAILED_SHOWN_MS : DONE_SHOWN_MS, () => put(slot, null));
  }

  return {
    motion: null,
    exchange: null,

    applyExchange: ({ id, deviceId, command, direction, done, total, outcome }) => {
      const current = get().exchange;
      const isCurrent = current?.id === id && current.outcome === null;
      if (outcome !== null) {
        if (isCurrent) {
          end("exchange", { ...current, done, total }, outcome);
        }
        return;
      }
      put("exchange", {
        id,
        operation: OPERATIONS[command] ?? (direction === "tx" ? "Send" : "Receive"),
        direction,
        deviceId,
        fileName: null,
        unit: "packets",
        done,
        total,
        outcome: null,
        // One exchange after another (a save, then its verify; many devices in a row) keeps the row.
        visible: current?.visible ?? false,
      });
      if (!isCurrent) {
        later("exchange", SHOW_AFTER_MS, () => {
          const waited = get().exchange;
          if (waited) {
            put("exchange", { ...waited, visible: true });
          }
        });
      }
    },

    showMotion: (transfer) => {
      clearTimeout(timers.motion);
      put("motion", { ...transfer, outcome: null, visible: true });
    },

    endMotion: (outcome) => {
      const current = get().motion;
      if (current === null || current.outcome !== null) {
        return;
      }
      if (outcome === null) {
        put("motion", null);
      } else {
        end("motion", current, outcome);
      }
    },

    reset: () => {
      clearTimeout(timers.motion);
      clearTimeout(timers.exchange);
      set({ motion: null, exchange: null });
    },
  };
});
