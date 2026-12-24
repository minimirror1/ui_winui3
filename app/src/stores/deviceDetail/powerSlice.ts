import {
  deviceErrorClear,
  devicePowerCtrl,
  deviceRebootMcu,
  deviceRelayLock,
  deviceRelayUnlock,
} from "@/ipc/device";
import type { RelayLockDto } from "@/ipc/RelayLockDto";
import { detailMessage as message, type DetailMessage } from "@/lib/detailMessage";
import { canSetPower, capture, toMessage } from "./helpers";
import type { DeviceDetailSlice, McuRebootState, PowerSlice } from "./types";

/** `LockRelay()` — the locked state, which is also where every device starts. */
const LOCKED_RELAY = {
  isRelayUnlocked: false,
  relayAutoLockSecondsRemaining: 0,
  relayAutoLockDeadlineMs: null as number | null,
};

export const POWER_INITIAL = {
  powerStatusMessage: null as DetailMessage | null,
  mcuReboot: null as McuRebootState | null,
  ...LOCKED_RELAY,
};

/**
 * Mirrors the backend's unlock window into the store. A window the backend did not open (or
 * already closed) mirrors as locked — the UI never claims more access than Rust granted.
 */
function relayStateFrom(relay: RelayLockDto) {
  return relay.isUnlocked
    ? {
        isRelayUnlocked: true,
        relayAutoLockSecondsRemaining: relay.secondsRemaining,
        relayAutoLockDeadlineMs: Date.now() + relay.secondsRemaining * 1000,
      }
    : { ...LOCKED_RELAY };
}

export const createPowerSlice: DeviceDetailSlice<PowerSlice> = (set, get) => ({
  ...POWER_INITIAL,

  unlockRelay: async (deviceId) => {
    const isCurrent = capture();
    set({ powerStatusMessage: null });
    try {
      const relay = await deviceRelayUnlock(deviceId);
      if (!isCurrent()) return;
      // 백엔드가 유효창을 열어 줬을 때만 UI 도 해제된다 — 열지 못했다면(연결 없음, IPC
      // 실패) 잠긴 상태가 맞다. 해제는 실패하는 쪽이 안전하다.
      set(relayStateFrom(relay));
    } catch (err) {
      if (!isCurrent()) return;
      set({
        ...LOCKED_RELAY,
        powerStatusMessage: message("DeviceDetail_Power_UnlockFailed", undefined, toMessage(err)),
      });
    }
  },

  lockRelay: async (deviceId) => {
    // 잠금은 먼저 적용하고 백엔드에 알린다 — IPC 가 실패해도 UI 가 해제된 채로 남지 않는다
    // (백엔드 유효창은 호출이 닿지 않아도 15초 뒤 스스로 닫힌다).
    set({ ...LOCKED_RELAY });
    try {
      await deviceRelayLock(deviceId);
    } catch {
      // 알릴 수 없었더라도 유효창은 만료로 닫힌다.
    }
  },

  tickRelayAutoLock: (deviceId) => {
    const { isRelayUnlocked, relayAutoLockDeadlineMs } = get();
    if (!isRelayUnlocked || relayAutoLockDeadlineMs === null) {
      return;
    }

    const remaining = Math.ceil((relayAutoLockDeadlineMs - Date.now()) / 1000);
    if (remaining <= 0) {
      void get().lockRelay(deviceId);
      return;
    }
    set({ relayAutoLockSecondsRemaining: remaining });
  },

  setPower: async (deviceId, action) => {
    // `CanSetPowerOn`/`CanSetPowerOff`. The buttons are disabled on the same condition; the
    // store repeats it because it is the programmatic entry point, and the backend repeats the
    // unlock half of it again so neither check is the only one.
    if (!canSetPower(get().isRelayUnlocked, get().device, action)) {
      return;
    }

    const isCurrent = capture();
    set({ powerStatusMessage: null });
    try {
      const result = await devicePowerCtrl(deviceId, action);
      if (!isCurrent()) return;
      set({
        ...(result.device ? { device: result.device } : {}),
        // 거부됐으면 유효창이 닫혀 있다는 뜻이므로 UI 도 따라 잠긴다.
        ...relayStateFrom(result.relay),
        // The only refusal is the relay guard; its detail (`RELAY_NOT_UNLOCKED`) is a fixed
        // English sentence saying what the key says — not diagnostic, so it is not shown.
        powerStatusMessage: !result.success
          ? message("DeviceDetail_Power_Refused")
          : result.device
            ? null
            : message("DeviceDetail_Power_NoResponse"),
      });
    } catch (err) {
      if (!isCurrent()) return;
      set({
        powerStatusMessage: message("DeviceDetail_Power_Failed", undefined, toMessage(err)),
      });
    }
  },

  rebootMcu: async (deviceId) => {
    const { isRelayUnlocked, mcuReboot } = get();
    if (!isRelayUnlocked || (mcuReboot !== null && mcuReboot.step !== "done")) {
      return;
    }

    const isCurrent = capture();
    // 백엔드는 보내기 전에 유효창을 닫는다 — 해제 한 번에 재부팅 한 번. UI 도 바로 잠근다.
    set({ ...LOCKED_RELAY, powerStatusMessage: null, mcuReboot: { step: "sending" } });
    try {
      const { outcome, errorDetail, device } = await deviceRebootMcu(deviceId);
      if (!isCurrent()) return;
      // `relay` 는 비추지 않는다: 기다리는 최대 30초 사이에 다시 푼 잠금은 그 자신의 응답이 이미 비췄다.
      set({
        ...(device ? { device } : {}),
        mcuReboot: { step: "done", outcome, detail: errorDetail },
      });
    } catch (err) {
      if (!isCurrent()) return;
      set({ mcuReboot: { step: "done", outcome: "failed", detail: toMessage(err) } });
    }
  },

  mcuRebootAccepted: () => {
    if (get().mcuReboot?.step === "sending") {
      set({ mcuReboot: { step: "waiting" } });
    }
  },

  clearDeviceError: async (deviceId) => {
    // `CanClearError` — 에러가 없으면 보낼 것이 없다. 해제 여부와는 무관하다.
    if (get().device?.hasError !== true) {
      return;
    }

    const isCurrent = capture();
    set({ powerStatusMessage: null });
    try {
      const device = await deviceErrorClear(deviceId);
      if (!isCurrent()) return;
      set(device ? { device } : { powerStatusMessage: message("DeviceDetail_Power_NoResponse") });
    } catch (err) {
      if (!isCurrent()) return;
      set({
        powerStatusMessage: message(
          "DeviceDetail_Power_ClearErrorFailed",
          undefined,
          toMessage(err),
        ),
      });
    }
  },
});
