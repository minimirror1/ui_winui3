import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { BACKEND_CONNECTION_TEST_STEP_EVENT } from "@/ipc/events";
import { useConnectionTestStore } from "@/stores/connectionTestStore";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";

/**
 * Subscribes to `backend://connection-test-step`, same shape as `shell/useTrafficEvents.ts`.
 * Outside a Tauri webview (tests, web preview) `listen()` rejects and is swallowed.
 */
export function useConnectionTestEvents() {
  useEffect(() => {
    const unlisten = listen<BackendConnectionTestStepDto>(BACKEND_CONNECTION_TEST_STEP_EVENT, (event) => {
      useConnectionTestStore.getState().applyStep(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);
}
