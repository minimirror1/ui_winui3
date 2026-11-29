import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import i18n from "@/i18n";
import { useToastStore } from "@/stores/toastStore";

/**
 * Plain-English `Err` strings a Rust command returns with no `*Code` DTO of their own to localize
 * through, mapped to an i18n key so they never reach the user untranslated.
 */
const RAW_ERROR_I18N_KEYS: Record<string, string> = {
  "Connection test already running.": "BackendTest_AlreadyRunning",
  // `INCOMPLETE_WEEK_ERROR` in `commands/ops.rs` — the host-side guard on a device write.
  "Operating hours must cover all seven days.": "OperatingHours_Error_IncompleteWeek",
};

/**
 * `INVALID_DAYS_ERROR_PREFIX` in `acc-protocol`'s `operating_hours.rs` — a device write refused for
 * invalid hours; the day codes (`"MON, SAT"`) follow it.
 */
const INVALID_DAYS_ERROR_PREFIX =
  "Operating hours must open before they close, between 00:00 and 23:59, on every open day. Invalid: ";

/** Translates a known raw backend error string; any other message passes through unchanged. */
export function localizeRawErrorMessage(message: string): string {
  if (message.startsWith(INVALID_DAYS_ERROR_PREFIX)) {
    const days = message
      .slice(INVALID_DAYS_ERROR_PREFIX.length)
      .split(", ")
      .map((day) => i18n.t(`OperatingHours_Day_${day}`, { defaultValue: day }))
      .join(", ");
    return `${days}: ${i18n.t("OperatingHours_Error_InvalidHours")}`;
  }
  const key = RAW_ERROR_I18N_KEYS[message];
  return key ? i18n.t(key) : message;
}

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
    useToastStore.getState().show(localizeRawErrorMessage(message), { variant: "error" });
    throw err;
  });
}
