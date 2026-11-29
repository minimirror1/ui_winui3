import { useTauriEvent } from "@/lib/useTauriEvent";
import { MOTION_TRANSFER_PROGRESS_EVENT } from "@/ipc/events";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import { useMotionTransferStore } from "@/stores/motionTransferStore";

/**
 * Feeds `motion://transfer-progress` into `motionTransferStore` for the app's lifetime. Mounted
 * once in `AppShell`, not in the Motion tab, so a transfer keeps advancing while that tab (or
 * the device page) is closed.
 */
export function useMotionTransferEvents() {
  useTauriEvent<MotionTransferProgressPayload>(MOTION_TRANSFER_PROGRESS_EVENT, (payload) =>
    useMotionTransferStore.getState().applyProgress(payload),
  );
}
