import { useTauriEvent } from "@/lib/useTauriEvent";
import { BACKEND_CONNECTION_TEST_STEP_EVENT } from "@/ipc/events";
import { useConnectionTestStore } from "@/stores/connectionTestStore";
import type { BackendConnectionTestStepDto } from "@/ipc/BackendConnectionTestStepDto";

/**
 * Subscribes to `backend://connection-test-step`, same shape as `shell/useTrafficEvents.ts`.
 * Outside a Tauri webview (tests, web preview) `listen()` rejects and is swallowed.
 */
export function useConnectionTestEvents() {
  useTauriEvent<BackendConnectionTestStepDto>(BACKEND_CONNECTION_TEST_STEP_EVENT, (payload) => {
    useConnectionTestStore.getState().applyStep(payload);
  });
}
