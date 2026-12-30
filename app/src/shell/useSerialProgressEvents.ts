import { useEffect } from "react";
import { MOTION_TRANSFER_FINISHED_EVENT, MOTION_TRANSFER_PROGRESS_EVENT, SERIAL_TRANSFER_PROGRESS_EVENT } from "@/ipc/events";
import type { MotionTransferFinishedPayload } from "@/ipc/MotionTransferFinishedPayload";
import type { MotionTransferProgressPayload } from "@/ipc/MotionTransferProgressPayload";
import type { SerialTransferProgressPayload } from "@/ipc/SerialTransferProgressPayload";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { useSerialProgressStore } from "@/stores/serialProgressStore";

type MotionState = ReturnType<typeof useMotionTransferStore.getState>;

/** A transfer started on this PC: `motionTransferStore` has all of it, the listed size of a pull included. */
function mirrorMotion({ active, lastFinished }: MotionState, previous?: MotionState) {
  const { showMotion, endMotion } = useSerialProgressStore.getState();
  if (active) {
    const isPull = active.direction === "pull";
    showMotion({
      id: active.startedAt,
      operation: isPull ? "MotionReceive" : "MotionSend",
      direction: isPull ? "rx" : "tx",
      deviceId: active.deviceId,
      fileName: active.name,
      unit: "bytes",
      done: active.latest.bytes,
      total: active.totalBytes,
    });
  } else if (previous?.active) {
    // No outcome: the push stopped to ask, and the indicator shows that instead.
    endMotion(lastFinished?.outcome ?? null);
  }
}

/** Feeds the sidebar's progress rows (`SerialProgressIndicator`). Mounted once in `AppShell`. */
export function useSerialProgressEvents() {
  useTauriEvent<SerialTransferProgressPayload>(SERIAL_TRANSFER_PROGRESS_EVENT, (payload) =>
    useSerialProgressStore.getState().applyExchange(payload),
  );

  useEffect(() => {
    mirrorMotion(useMotionTransferStore.getState());
    return useMotionTransferStore.subscribe(mirrorMotion);
  }, []);

  // A push from a phone (LAN web) is not in `motionTransferStore`; only pushes can start there.
  useTauriEvent<MotionTransferProgressPayload>(MOTION_TRANSFER_PROGRESS_EVENT, (payload) => {
    if (useMotionTransferStore.getState().active === null) {
      useSerialProgressStore.getState().showMotion({
        id: 0,
        operation: "MotionSend",
        direction: "tx",
        deviceId: payload.deviceId,
        fileName: payload.path.replace(/^Motion\//, ""),
        unit: "bytes",
        done: payload.transferredBytes,
        total: payload.totalBytes,
      });
    }
  });
  useTauriEvent<MotionTransferFinishedPayload>(MOTION_TRANSFER_FINISHED_EVENT, ({ outcome }) => {
    if (useMotionTransferStore.getState().active === null) {
      useSerialProgressStore.getState().endMotion(outcome === "needsChoice" ? null : outcome);
    }
  });
}
