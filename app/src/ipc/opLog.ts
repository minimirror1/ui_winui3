import { invoke } from "@tauri-apps/api/core";

/** One line of `operation-history.jsonl` (`acc-core/src/oplog.rs`), as `op_log_recent` returns it. */
export interface OpLogEntry {
  ts: string;
  /** `YYYY-MM-DDTHH:mm:ss` on this PC's clock. */
  local: string;
  op_id: string;
  actor: { kind: string; role?: string; label?: string };
  action: string;
  targets: number[];
  params: Record<string, unknown>;
  outcome: "ok" | "error" | "cancelled";
  error_code?: string;
}

/** The newest matching entries, newest first, at most 500. */
export function opLogRecent(query: {
  actor?: string;
  device?: number;
  errorsOnly?: boolean;
}): Promise<OpLogEntry[]> {
  return invoke<OpLogEntry[]>("op_log_recent", query);
}

/**
 * The clicks that reach no other command (`oplog.rs` `UI_ACTIONS`, keep in step). Everything else is
 * recorded by the backend command it calls, so logging it here too would write it twice.
 */
export const UI_ACTIONS = ["ui.dashboard.unlock", "ui.dashboard.lock"] as const;

export type UiAction = (typeof UI_ACTIONS)[number];

/**
 * `op_log_ui_action`. `detail: "auto"` = the app did it by itself (recorded as actor `system`).
 * Plain `invoke`, never rejects: the history must not disturb the click.
 */
export async function logUiAction(action: UiAction, target?: number, detail?: "auto"): Promise<void> {
  try {
    await invoke("op_log_ui_action", { action, target, detail });
  } catch {
    // No backend (tests / web preview) or a refused call: nothing the operator can act on.
  }
}
