import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { troubleshootToastAction } from "@/components/troubleshootToastAction";
import { backendErrorMessage, describeBackendError } from "@/ipc/backendErrors";
import { troubleshootingForBackendError } from "@/manual/troubleshootingLinks";
import { useToastStore } from "@/stores/toastStore";

/**
 * Translates a raw backend error string into friendly ko/en text via `describeBackendError`'s
 * table; text no rule knows becomes a generic "couldn't finish" message.
 */
export function localizeRawErrorMessage(message: string): string {
  return backendErrorMessage(describeBackendError(message));
}

/**
 * Thin wrapper around `@tauri-apps/api/core`'s `invoke` for commands whose failure should reach
 * the user instead of disappearing into a `catch {}` the way legacy code (e.g. `SettingsService.cs`)
 * did (`docs/migration-status.md` §5 "에러 처리 중앙화" — an intentional behavior change, not a
 * port). Pushes a toast with the friendly error text (the raw text folded under "자세히"), then
 * rethrows so a caller that already has its own inline error UI can still handle it without a
 * redundant toast underneath.
 */
export function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  return tauriInvoke<T>(cmd, args, options).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const description = describeBackendError(message);
    useToastStore.getState().show(backendErrorMessage(description), {
      variant: "error",
      detail: message,
      action: troubleshootToastAction(troubleshootingForBackendError(description)),
    });
    throw err;
  });
}
