import { useEffect } from "react";
import { troubleshootToastAction } from "@/components/troubleshootToastAction";
import i18n from "@/i18n";
import { GLOBAL_ERROR_LINK } from "@/manual/troubleshootingLinks";
import { useToastStore } from "@/stores/toastStore";

const COLLAPSE_WINDOW_MS = 2000;

/**
 * Front companion to the Rust panic hook (`src-tauri/src/panic_hook.rs`, Phase 21) and
 * `components/ErrorBoundary.tsx` (Phase 14a) — the last piece of `docs/architecture.md` §6.2
 * item 4's global safety net. `ErrorBoundary` only catches errors thrown during React render;
 * this covers what reaches `window` instead: synchronous script errors and unhandled promise
 * rejections. Installed once from `App.tsx`; a tight error loop collapses into one toast per
 * `COLLAPSE_WINDOW_MS` instead of spamming the stack.
 */
export function useGlobalErrorHooks(): void {
  useEffect(() => {
    let lastMessage = "";
    let lastMessageAt = 0;

    function notify(message: string): boolean {
      const now = Date.now();
      if (message === lastMessage && now - lastMessageAt < COLLAPSE_WINDOW_MS) {
        return false;
      }
      lastMessage = message;
      lastMessageAt = now;
      useToastStore.getState().show(i18n.t("GlobalErrorHooks_Toast"), {
        variant: "error",
        action: troubleshootToastAction(GLOBAL_ERROR_LINK),
      });
      return true;
    }

    function handleError(event: ErrorEvent): void {
      const message = event.message || event.error?.message;
      if (!message) {
        return;
      }
      if (notify(message)) {
        console.error("Unhandled window error", event.error ?? message);
      }
    }

    function handleRejection(event: PromiseRejectionEvent): void {
      const reason = event.reason;
      const message = reason instanceof Error ? reason.message : String(reason ?? "");
      if (!message) {
        return;
      }
      if (notify(message)) {
        console.error("Unhandled promise rejection", reason);
      }
    }

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleRejection);
    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleRejection);
    };
  }, []);
}
