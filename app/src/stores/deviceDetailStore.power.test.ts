import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deviceErrorClear,
  devicePowerCtrl,
  deviceRelayLock,
  deviceRelayUnlock,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { PowerCtrlDto } from "@/ipc/PowerCtrlDto";
import { makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "./deviceDetailStore";

/**
 * **안전 로직 전용 회귀 테스트** (`docs/migration-plan.md` R3, `docs/architecture.md` §10-4).
 *
 * 릴레이 해제 → 조작 → 15초 자동 재잠금, 그리고 잠겨 있거나 릴레이 상태가 맞지 않을 때
 * 조작이 장치에 닿지 않는다는 것. 백엔드 쪽 같은 판정은
 * `src-tauri/crates/acc-protocol/tests/relay_unlock_guard.rs` 에 있다.
 */
vi.mock("@/ipc/device");

const relayUnlock = vi.mocked(deviceRelayUnlock);
const relayLock = vi.mocked(deviceRelayLock);
const powerCtrl = vi.mocked(devicePowerCtrl);
const errorClear = vi.mocked(deviceErrorClear);

const DEVICE_ID = 3;

function device(overrides: Partial<DeviceDto> = {}): DeviceDto {
  return makeDevice({
    id: DEVICE_ID,
    name: `Device ${DEVICE_ID}`,
    statusMessage: "Stopped",
    motionState: "Stopped",
    cardStatus: "Ready",
    motorCount: 3,
    ...overrides,
  });
}

function powerResult(overrides: Partial<PowerCtrlDto> = {}): PowerCtrlDto {
  return {
    success: true,
    errorDetail: "",
    device: device({ powerStatus: "ON" }),
    relay: { isUnlocked: true, secondsRemaining: 15 },
    ...overrides,
  };
}

/** The state after a completed slide: unlocked, with the backend's 15s window open. */
async function unlock() {
  relayUnlock.mockResolvedValue({ isUnlocked: true, secondsRemaining: 15 });
  await useDeviceDetailStore.getState().unlockRelay(DEVICE_ID);
}

describe("deviceDetailStore — power relay", () => {
  beforeEach(() => {
    relayUnlock.mockReset();
    relayLock.mockReset();
    powerCtrl.mockReset();
    errorClear.mockReset();
    relayLock.mockResolvedValue({ isUnlocked: false, secondsRemaining: 0 });
    useDeviceDetailStore.getState().reset();
    useDeviceDetailStore.setState({ device: device() });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    useDeviceDetailStore.getState().reset();
  });

  it("starts locked, with no countdown", () => {
    const state = useDeviceDetailStore.getState();

    expect(state.isRelayUnlocked).toBe(false);
    expect(state.relayAutoLockSecondsRemaining).toBe(0);
    expect(state.relayAutoLockDeadlineMs).toBeNull();
  });

  it("unlocks for 15 seconds once the backend opens its window", async () => {
    await unlock();

    expect(relayUnlock).toHaveBeenCalledWith(DEVICE_ID);
    const state = useDeviceDetailStore.getState();
    expect(state.isRelayUnlocked).toBe(true);
    expect(state.relayAutoLockSecondsRemaining).toBe(15);
    expect(state.relayAutoLockDeadlineMs).toBe(Date.now() + 15_000);
  });

  it("stays locked when the backend declines to unlock", async () => {
    relayUnlock.mockResolvedValue({ isUnlocked: false, secondsRemaining: 0 });

    await useDeviceDetailStore.getState().unlockRelay(DEVICE_ID);

    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("stays locked when the unlock call fails outright", async () => {
    relayUnlock.mockRejectedValue(new Error("not connected"));

    await useDeviceDetailStore.getState().unlockRelay(DEVICE_ID);

    const state = useDeviceDetailStore.getState();
    expect(state.isRelayUnlocked).toBe(false);
    expect(state.powerStatusMessage).toEqual({
      key: "DeviceDetail_Power_UnlockFailed",
      detail: "not connected",
    });
  });

  it("sends POWER_CTRL once unlocked and refreshes the window", async () => {
    await unlock();
    vi.advanceTimersByTime(10_000);
    powerCtrl.mockResolvedValue(powerResult());

    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "On");

    expect(powerCtrl).toHaveBeenCalledWith(DEVICE_ID, "On");
    const state = useDeviceDetailStore.getState();
    expect(state.device?.powerStatus).toBe("ON");
    // `StartRelayAutoLockTimer()` after the command — a fresh 15s, not the 5s that were left.
    expect(state.relayAutoLockSecondsRemaining).toBe(15);
    expect(state.relayAutoLockDeadlineMs).toBe(Date.now() + 15_000);
  });

  it("sends nothing while the relay is locked", async () => {
    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "On");
    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "Off");

    expect(powerCtrl).not.toHaveBeenCalled();
  });

  it("refuses ON while the relay already reads ON, and OFF while it reads OFF", async () => {
    await unlock();

    // `CanSetPowerOn() => IsRelayUnlocked && !IsRelayOn`.
    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "Off");
    expect(powerCtrl).not.toHaveBeenCalled();

    useDeviceDetailStore.setState({ device: device({ powerStatus: "ON" }) });
    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "On");
    expect(powerCtrl).not.toHaveBeenCalled();

    powerCtrl.mockResolvedValue(powerResult({ device: device({ powerStatus: "OFF" }) }));
    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "Off");
    expect(powerCtrl).toHaveBeenCalledWith(DEVICE_ID, "Off");
  });

  it("locks and reports when the backend refuses the command", async () => {
    await unlock();
    powerCtrl.mockResolvedValue(
      powerResult({
        success: false,
        errorDetail:
          "Power control refused: the relay is not unlocked. Unlock it with the slider and act within 15 seconds.",
        device: null,
        relay: { isUnlocked: false, secondsRemaining: 0 },
      }),
    );

    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "On");

    const state = useDeviceDetailStore.getState();
    expect(state.isRelayUnlocked).toBe(false);
    expect(state.powerStatusMessage).toEqual({ key: "DeviceDetail_Power_Refused" });
  });

  it("re-locks on the first tick after 15 seconds", async () => {
    await unlock();

    vi.advanceTimersByTime(5_000);
    useDeviceDetailStore.getState().tickRelayAutoLock(DEVICE_ID);
    expect(useDeviceDetailStore.getState().relayAutoLockSecondsRemaining).toBe(10);
    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(true);

    vi.advanceTimersByTime(10_000);
    useDeviceDetailStore.getState().tickRelayAutoLock(DEVICE_ID);

    const state = useDeviceDetailStore.getState();
    expect(state.isRelayUnlocked).toBe(false);
    expect(state.relayAutoLockSecondsRemaining).toBe(0);
    expect(state.relayAutoLockDeadlineMs).toBeNull();
    expect(relayLock).toHaveBeenCalledWith(DEVICE_ID);
  });

  it("re-locks on one late tick, not after 15 more ticks", async () => {
    // A throttled interval (background window) delivers far fewer ticks than seconds elapsed. A
    // countdown that just decremented would still read "unlocked" here.
    await unlock();

    vi.advanceTimersByTime(60_000);
    useDeviceDetailStore.getState().tickRelayAutoLock(DEVICE_ID);

    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("locks immediately even if the backend cannot be told", async () => {
    await unlock();
    relayLock.mockRejectedValue(new Error("not connected"));

    await useDeviceDetailStore.getState().lockRelay(DEVICE_ID);

    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("locks on reset (leaving the page, or switching device)", async () => {
    await unlock();

    useDeviceDetailStore.getState().reset();

    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("clears an error without needing an unlock, and only when there is one", async () => {
    await useDeviceDetailStore.getState().clearDeviceError(DEVICE_ID);
    expect(errorClear).not.toHaveBeenCalled();

    useDeviceDetailStore.setState({ device: device({ hasError: true }) });
    errorClear.mockResolvedValue(device({ hasError: false }));

    await useDeviceDetailStore.getState().clearDeviceError(DEVICE_ID);

    expect(errorClear).toHaveBeenCalledWith(DEVICE_ID);
    expect(useDeviceDetailStore.getState().device?.hasError).toBe(false);
    expect(useDeviceDetailStore.getState().isRelayUnlocked).toBe(false);
  });

  it("reports no response when power was sent but the device did not answer", async () => {
    await unlock();
    powerCtrl.mockResolvedValue(powerResult({ device: null }));

    await useDeviceDetailStore.getState().setPower(DEVICE_ID, "On");

    const state = useDeviceDetailStore.getState();
    expect(state.powerStatusMessage).toEqual({ key: "DeviceDetail_Power_NoResponse" });
    expect(state.device?.powerStatus).toBe(device().powerStatus);
    expect(state.isRelayUnlocked).toBe(true);
  });

  it("reports no response after an unanswered error clear", async () => {
    useDeviceDetailStore.setState({ device: device({ hasError: true }) });
    errorClear.mockResolvedValue(null);

    await useDeviceDetailStore.getState().clearDeviceError(DEVICE_ID);

    const state = useDeviceDetailStore.getState();
    expect(state.powerStatusMessage).toEqual({ key: "DeviceDetail_Power_NoResponse" });
    expect(state.device?.hasError).toBe(true);
  });
});
