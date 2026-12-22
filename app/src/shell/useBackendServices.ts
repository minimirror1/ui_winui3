import { useEffect } from "react";
import i18n from "@/i18n";
import { hasTauriBackend } from "@/ipc/app";
import { backendTasksSetAllowed } from "@/ipc/backend";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useToastStore } from "@/stores/toastStore";

/** Waits before each retry of a failed start. */
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000];

/**
 * Step 7 of `App.xaml.cs:27-63` — `StartBackendServices()`, once the boot gate has settled.
 *
 * The gate is `backendSettingsStore.backendTasksAllowed`, set by
 * [`useBackendApiKeyBoot`](./useBackendApiKeyBoot.ts) (a key was already stored) or by
 * `ApiKeyPromptDialog`'s 저장. Dismissing the prompt without saving (Esc, a backdrop click, or
 * "API 키 없이 시작") leaves it closed, and this hook then never asks Rust to start anything —
 * WinUI's one-shot `OnLaunched` check, preserved.
 *
 * Only the opening direction is mirrored. The gate does not re-close during a session, and
 * stopping the services is Rust-owned (`WindowEvent::CloseRequested` /
 * `RunEvent::ExitRequested`), so there is nothing for the frontend to do on shutdown — and no
 * spurious stop goes out while the boot presence check is still in flight.
 *
 * The real guard is on the Rust side regardless: `backend_tasks_set_allowed(true)` re-reads the
 * credential store and starts nothing without a key (`docs/architecture.md` §10 item 10).
 */
export function useBackendServices() {
  const allowed = useBackendSettingsStore((state) => state.backendTasksAllowed);

  useEffect(() => {
    if (!allowed) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const start = (retries: number) => {
      backendTasksSetAllowed(true).catch((error: unknown) => {
        // Without a Tauri backend (tests / web preview) there are no services to start.
        if (cancelled || !hasTauriBackend()) {
          return;
        }
        if (retries < RETRY_DELAYS_MS.length) {
          timer = setTimeout(() => start(retries + 1), RETRY_DELAYS_MS[retries]);
          return;
        }
        useToastStore.getState().show(i18n.t("BackendServices_StartFailed"), {
          variant: "warning",
          persistent: true,
          detail: String(error),
        });
      });
    };
    start(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [allowed]);
}
