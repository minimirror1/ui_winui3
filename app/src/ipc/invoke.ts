import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";

/**
 * Thin wrapper around `@tauri-apps/api/core`'s `invoke` for commands whose failure should reach
 * the user instead of disappearing into a `catch {}` the way legacy code (e.g. `SettingsService.cs`)
 * did (`docs/migration-status.md` §5 "에러 처리 중앙화" — an intentional behavior change, not a
 * port). Pushes a toast with the error message, then rethrows so a caller that already has its
 * own inline error UI can still handle it without a redundant toast underneath.
 */
export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  return tauriInvoke<T>(cmd, args, options).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    useToastStore.getState().show(message);
    throw err;
  });
}
