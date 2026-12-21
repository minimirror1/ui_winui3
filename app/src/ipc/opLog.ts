import { invoke } from "@tauri-apps/api/core";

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
