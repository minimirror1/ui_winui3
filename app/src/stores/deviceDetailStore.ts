import { create } from "zustand";
import {
  deviceErrorClear,
  deviceGetFile,
  deviceGetFiles,
  deviceGetMotorState,
  deviceGetMotors,
  deviceMotionCtrl,
  deviceMoveMotor,
  devicePing,
  devicePowerCtrl,
  deviceRelayLock,
  deviceRelayUnlock,
  deviceSaveFile,
  deviceVerifyFile,
  type MotionAction,
  type PowerAction,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { MotorDto } from "@/ipc/MotorDto";
import type { RelayLockDto } from "@/ipc/RelayLockDto";
import { formatPositionDisplay, rawToAngle } from "@/lib/motor";
import type { FileTreeNode } from "@/routes/device-detail/FilesTab/fileTreeModel";

/**
 * Mirror of `acc_protocol::firmware::READ_FAILURE_SAVE_BLOCK_WARNING`, for the one failure the
 * backend never gets to judge: the IPC call itself throwing. Keep the two in step.
 */
const READ_FAILURE_SAVE_BLOCK_WARNING =
  "파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장이 차단됩니다.";

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** `IsRelayOn => SelectedDevice?.PowerStatus == "ON"`. */
export function isRelayOn(device: DeviceDto | null): boolean {
  return device?.powerStatus === "ON";
}

/**
 * `CanSetPowerOn() => IsRelayUnlocked && !IsRelayOn` and `CanSetPowerOff()`, its mirror.
 *
 * One implementation for both the disabled state of the Power tab's buttons and the store
 * action's own check, so the two cannot drift apart.
 */
export function canSetPower(
  isRelayUnlocked: boolean,
  device: DeviceDto | null,
  action: PowerAction,
): boolean {
  return isRelayUnlocked && (action === "On" ? !isRelayOn(device) : isRelayOn(device));
}

/**
 * A status or error line, kept untranslated so the components can render it in the UI language:
 * `t(key, params)`. `detail` is the raw backend/IPC text, shown as-is next to (or folded under)
 * the translated sentence — it is diagnostic, never the sentence itself.
 */
export interface DetailMessage {
  key: string;
  params?: Record<string, string | number>;
  detail?: string;
}

function message(
  key: string,
  params?: Record<string, string | number>,
  detail?: string,
): DetailMessage {
  return {
    key,
    ...(params ? { params } : {}),
    ...(detail !== undefined && detail !== "" ? { detail } : {}),
  };
}

interface DeviceDetailState {
  device: DeviceDto | null;
  motors: MotorDto[];
  isLoading: boolean;
  /**
   * `RegisterLoadError`, split per section so each alert can offer its own retry. Each holds the
   * latest failure of that section's loader (`loadDevice`/`fetchMotors`/`fetchFiles`) and is
   * cleared when that loader runs again and succeeds.
   */
  deviceLoadError: DetailMessage | null;
  motorsLoadError: DetailMessage | null;
  filesLoadError: DetailMessage | null;
  motorsStatusMessage: DetailMessage | null;
  /** `IsMotorPollingEnabled` — the grid's polling toggle. */
  isMotorPollingEnabled: boolean;
  /** `MotorPollingIntervalMs`, default `1000` as in the view model. */
  motorPollingIntervalMs: number;

  /** `PingDeviceAsync` for the detail page — the dashboard's `DeviceDto` lacks the motor/address
   *  fields this page needs, so the page re-pings rather than reusing the dashboard's copy. */
  loadDevice: (deviceId: number) => Promise<void>;
  reset: () => void;
  setMotorPollingEnabled: (enabled: boolean) => void;
  setMotorPollingIntervalMs: (ms: number) => void;
  /** `LoadMotorsForDeviceAsync` — GET_MOTORS, the full snapshot. */
  fetchMotors: (deviceId: number) => Promise<void>;
  /** `RefreshMotorStateForDeviceAsync` — GET_MOTOR_STATE, merged onto the current motors. */
  pollMotorState: (deviceId: number) => Promise<void>;
  /**
   * Applies a `device://motor-state` event — the Rust-side motor-status polling loop's result,
   * already merged onto whatever snapshot it was seeded with (`useMotorPolling`).
   */
  applyMotorState: (motors: MotorDto[]) => void;
  /** `RefreshMotorsAsync` — the manual "Refresh" button: both of the above in sequence. */
  refreshMotors: (deviceId: number) => Promise<void>;
  playMotion: (deviceId: number) => Promise<void>;
  stopMotion: (deviceId: number) => Promise<void>;
  pauseMotion: (deviceId: number) => Promise<void>;
  repeatPlayMotion: (deviceId: number) => Promise<void>;
  seekMotion: (deviceId: number, seconds: number) => Promise<void>;
  /**
   * `MoveMotorAsync` — fires MOVE with the slider's committed raw position. `position` is raw,
   * mirroring WinUI sending the bound `motor.Position` (already written by the slider's
   * `AnglePosition` setter before `Slider_PointerCaptureLost` executes the command).
   */
  moveMotor: (deviceId: number, motorId: number, position: number) => Promise<void>;

  // ── Files tab ──────────────────────────────────────────────────────

  /** `Files` — the flat GET_FILES listing; `buildFileTree` restores the tree from it. */
  files: FileEntryDto[];
  /** `SelectedFile`. The path is the identity here, as it is for the device and the save guard. */
  selectedFile: FileTreeNode | null;
  /** `FileContent` — the editor's text, which is what Save/Verify send. */
  fileContent: string;
  isFileLoading: boolean;
  /** `IsFileSaveBlocked` — `CanSaveFile` is its inverse. */
  isFileSaveBlocked: boolean;
  /** `FileSaveBlockWarning`. */
  fileSaveBlockWarning: string;
  /** `FilesStatusMessage`. */
  filesStatusMessage: DetailMessage | null;
  /**
   * The token `device_save_file` demands, as issued by the load that read this file intact;
   * `null` whenever there is no such read. The backend refuses a save without it, so this is a
   * guard the UI cannot talk its way past — see `commands/files.rs`.
   */
  fileSaveToken: string | null;
  /** `VerificationResult`. */
  verificationResult: DetailMessage | null;
  /** `IsVerificationDialogOpen`. */
  isVerificationDialogOpen: boolean;

  /** `LoadFilesForDeviceAsync` — GET_FILES, then clear the selection as the view model does. */
  fetchFiles: (deviceId: number, announceRefresh?: boolean) => Promise<void>;
  /** `OnSelectedFileChanged` → `LoadFileContentAsync`. */
  selectFile: (deviceId: number, node: FileTreeNode) => Promise<void>;
  setFileContent: (content: string) => void;
  /** `SaveFileAsync`. */
  saveFile: (deviceId: number) => Promise<void>;
  /** `VerifyFileAsync`. */
  verifyFile: (deviceId: number) => Promise<void>;
  closeVerificationDialog: () => void;

  // ── Power tab ──────────────────────────────────────────────────────
  //
  // **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3). These fields only *mirror* the
  // relay's unlocked state; the state that decides whether a POWER_CTRL reaches the device
  // lives in Rust (`commands/power.rs`, `acc_protocol::relay::RelayUnlockGuard`). Getting them
  // wrong can leave a stale button enabled — it cannot switch a relay.

  /** `IsRelayUnlocked`. */
  isRelayUnlocked: boolean;
  /** `RelayAutoLockSecondsRemaining` — 15 down to 0 while unlocked, 0 while locked. */
  relayAutoLockSecondsRemaining: number;
  /**
   * When the unlock window closes, as `Date.now()` milliseconds; `null` while locked.
   *
   * The countdown is derived from this rather than decremented, because a throttled interval
   * (background window, busy tab) would otherwise under-count and keep the UI claiming the relay
   * is unlocked long after the backend's window shut.
   */
  relayAutoLockDeadlineMs: number | null;
  /** The one line the Power tab shows for a refused or failed relay/error command. */
  powerStatusMessage: DetailMessage | null;

  /** `OnRelayUnlocked` — a completed slide. Registers the unlock with the backend first. */
  unlockRelay: (deviceId: number) => Promise<void>;
  /** `LockRelay` — auto-lock reached, device changed, or the Power tab was left. */
  lockRelay: (deviceId: number) => Promise<void>;
  /** The 1s countdown tick (`docs/architecture.md` §9 timer 11); locks once it reaches 0. */
  tickRelayAutoLock: (deviceId: number) => void;
  /** `SetPowerOnAsync`/`SetPowerOffAsync`, including their `CanExecute` guards. */
  setPower: (deviceId: number, action: PowerAction) => Promise<void>;
  /** `ClearErrorAsync` + `CanClearError`. */
  clearDeviceError: (deviceId: number) => Promise<void>;
}

/**
 * `SelectedFile = null; FileContent = ""; ClearFileSaveBlock()` — the state a fresh listing (or
 * a reset) leaves behind. No token survives it, so nothing can be saved until a file is read
 * again.
 */
const CLEARED_FILE_SELECTION = {
  selectedFile: null as FileTreeNode | null,
  fileContent: "",
  fileSaveToken: null as string | null,
  isFileSaveBlocked: false,
  fileSaveBlockWarning: "",
};

/** `LockRelay()` — the locked state, which is also where every device starts. */
const LOCKED_RELAY = {
  isRelayUnlocked: false,
  relayAutoLockSecondsRemaining: 0,
  relayAutoLockDeadlineMs: null as number | null,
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

const INITIAL_STATE = {
  device: null as DeviceDto | null,
  motors: [] as MotorDto[],
  isLoading: false,
  deviceLoadError: null as DetailMessage | null,
  motorsLoadError: null as DetailMessage | null,
  filesLoadError: null as DetailMessage | null,
  motorsStatusMessage: null as DetailMessage | null,
  isMotorPollingEnabled: false,
  motorPollingIntervalMs: 1000,
  files: [] as FileEntryDto[],
  isFileLoading: false,
  filesStatusMessage: null as DetailMessage | null,
  verificationResult: null as DetailMessage | null,
  isVerificationDialogOpen: false,
  powerStatusMessage: null as DetailMessage | null,
  ...CLEARED_FILE_SELECTION,
  ...LOCKED_RELAY,
};

export const useDeviceDetailStore = create<DeviceDetailState>((set, get) => {
  /**
   * Bumped by `reset()`, which the page runs whenever it leaves a device (◀/▶ or navigating
   * away). Every async action captures it before its IPC call and drops the result if it moved:
   * a late answer from the previous device must not land in the next device's state.
   */
  let generation = 0;
  /** `true` while the generation captured at the call is still the current one. */
  const capture = () => {
    const captured = generation;
    return () => captured === generation;
  };

  /** `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
   *  `SeekMotionAsync` — all fire-and-mostly-forget, matching the view model's blanket catch. */
  const applyMotion = async (deviceId: number, action: MotionAction, timeSeconds?: number) => {
    const isCurrent = capture();
    try {
      const device = await deviceMotionCtrl(deviceId, action, timeSeconds);
      if (device && isCurrent()) set({ device });
    } catch {
      // `ipc/invoke.ts` already toasted this (Phase 18) — just keep the fire-and-forget command
      // from becoming an unhandled rejection; the next status refresh will reflect reality.
    }
  };

  return {
    ...INITIAL_STATE,

    reset: () => {
      generation += 1;
      set({ ...INITIAL_STATE });
    },

    loadDevice: async (deviceId) => {
      const isCurrent = capture();
      set({ isLoading: true, deviceLoadError: null });
      try {
        const device = await devicePing(deviceId);
        if (!isCurrent()) return;
        set({
          device,
          isLoading: false,
          deviceLoadError: device ? null : message("DeviceDetail_Device_NotFound"),
        });
      } catch (err) {
        if (!isCurrent()) return;
        set({
          isLoading: false,
          deviceLoadError: message("DeviceDetail_Device_LoadFailed", undefined, toMessage(err)),
        });
      }
    },

    setMotorPollingEnabled: (enabled) => set({ isMotorPollingEnabled: enabled }),

    // `OnMotorPollingIntervalMsChanged`'s lower clamp; the combo box never offers anything below
    // 250, so this only guards a hand-built call (e.g. from a test).
    setMotorPollingIntervalMs: (ms) => set({ motorPollingIntervalMs: Math.max(ms, 100) }),

    fetchMotors: async (deviceId) => {
      const isCurrent = capture();
      try {
        const motors = await deviceGetMotors(deviceId);
        if (!isCurrent()) return;
        set({
          motors,
          motorsStatusMessage:
            motors.length === 0
              ? message("DeviceDetail_Motors_Empty")
              : message("DeviceDetail_Motors_Loaded", { count: motors.length }),
          motorsLoadError: null,
        });
      } catch (err) {
        if (!isCurrent()) return;
        const failure = message("DeviceDetail_Motors_LoadFailed", undefined, toMessage(err));
        set({ motorsStatusMessage: failure, motorsLoadError: failure });
      }
    },

    pollMotorState: async (deviceId) => {
      const isCurrent = capture();
      try {
        const motors = await deviceGetMotorState(deviceId, get().motors);
        if (isCurrent()) set({ motors });
      } catch {
        // Polling ticks stay silent on failure, matching `updateStatusMessage: false`.
      }
    },

    refreshMotors: async (deviceId) => {
      // `RefreshMotorsAsync` clears `LastLoadError` before loading.
      const isCurrent = capture();
      set({ motorsLoadError: null });
      await get().fetchMotors(deviceId);
      if (!isCurrent()) return;
      await get().pollMotorState(deviceId);
    },

    applyMotorState: (motors) => set({ motors }),

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),
    pauseMotion: (deviceId) => applyMotion(deviceId, "Pause"),
    repeatPlayMotion: (deviceId) => applyMotion(deviceId, "RepeatPlay"),
    seekMotion: (deviceId, seconds) => applyMotion(deviceId, "Seek", seconds),

    moveMotor: async (deviceId, motorId, position) => {
      // Optimistic update so the tile does not snap back to the pre-drag angle while the command
      // is in flight — the motor-status polling loop (when enabled) reconciles it shortly after.
      set({
        motors: get().motors.map((motor) =>
          motor.id === motorId
            ? {
                ...motor,
                position,
                anglePosition: rawToAngle(motor, position),
                positionDisplay: formatPositionDisplay(motor, position),
              }
            : motor,
        ),
      });

      try {
        await deviceMoveMotor(deviceId, motorId, position);
      } catch {
        // `ipc/invoke.ts` already toasted this (Phase 18) — fire-and-forget, matching
        // `SendBinaryCommandAsync`, so the optimistic update above stands; the next status
        // refresh reconciles it.
      }
    },

    fetchFiles: async (deviceId, announceRefresh = false) => {
      const isCurrent = capture();
      set({
        isFileLoading: true,
        ...(announceRefresh
          ? { filesStatusMessage: message("DeviceDetail_Files_Refreshing"), filesLoadError: null }
          : {}),
      });

      try {
        const listing = await deviceGetFiles(deviceId);
        if (!isCurrent()) return;
        // `SetFilesFailure` only reports: a listing that did not arrive says nothing about any
        // file, so the tree, the open file and its save authorization all stay as they were.
        if (!listing.success) {
          const failure = message("DeviceDetail_Files_LoadFailed", undefined, listing.errorDetail);
          set({ isFileLoading: false, filesStatusMessage: failure, filesLoadError: failure });
          return;
        }

        const device = get().device;
        set({
          isFileLoading: false,
          files: listing.entries,
          filesStatusMessage:
            listing.entries.length === 0
              ? message("DeviceDetail_Files_Empty")
              : message("DeviceDetail_Files_Loaded", { count: listing.entries.length }),
          filesLoadError: null,
          ...CLEARED_FILE_SELECTION,
          // `ApplyMotionFileSummary` — the listing is where Data Points comes from, and it
          // resets total duration / created-at to "Unavailable" on the way through.
          device: device
            ? {
                ...device,
                motionDataCount: listing.motionDataCount,
                motionTotalTimeMs: 0,
                motionCreatedAt: null,
              }
            : device,
        });
      } catch (err) {
        if (!isCurrent()) return;
        const failure = message("DeviceDetail_Files_LoadFailed", undefined, toMessage(err));
        set({ isFileLoading: false, filesStatusMessage: failure, filesLoadError: failure });
      }
    },

    selectFile: async (deviceId, node) => {
      // **안전 로직 — 회귀 금지.** 선택이 바뀌는 순간 이전 파일의 내용과 저장 허가를 버리고,
      // 이 파일의 로드가 돌아올 때까지 저장을 막는다. C# 은 이전 내용을 남겨둬서, 응답을
      // 기다리는 사이에 저장하면 새로 고른 파일이 이전 파일의 내용으로 덮어써졌다.
      const isCurrent = capture();
      set({
        ...CLEARED_FILE_SELECTION,
        selectedFile: node,
        isFileSaveBlocked: true,
        isFileLoading: true,
      });

      try {
        const result = await deviceGetFile(deviceId, node.path, node.size);
        // 응답을 기다리는 동안 선택이 바뀌었으면 다른 파일의 상태를 덮어쓰지 않는다
        // (`if (!ReferenceEquals(SelectedFile, file)) return;`).
        if (!isCurrent() || get().selectedFile?.path !== node.path) {
          return;
        }

        set({
          isFileLoading: false,
          fileContent: result.content,
          isFileSaveBlocked: result.isSaveBlocked,
          fileSaveBlockWarning: result.saveBlockWarning,
          fileSaveToken: result.saveToken,
          filesStatusMessage: result.success
            ? message("DeviceDetail_Files_FileLoaded", { path: node.path })
            : message("DeviceDetail_Files_FileLoadFailed", undefined, result.errorDetail),
        });
      } catch (err) {
        const detail = toMessage(err);
        if (!isCurrent() || get().selectedFile?.path !== node.path) {
          return;
        }

        // 읽지 못한 것은 읽지 못한 것이다 — 저장을 막는다.
        set({
          isFileLoading: false,
          isFileSaveBlocked: true,
          fileSaveBlockWarning: READ_FAILURE_SAVE_BLOCK_WARNING,
          fileSaveToken: null,
          filesStatusMessage: message("DeviceDetail_Files_FileLoadFailed", undefined, detail),
        });
      }
    },

    setFileContent: (content) => set({ fileContent: content }),

    saveFile: async (deviceId) => {
      const { selectedFile, fileContent, fileSaveToken, isFileSaveBlocked } = get();
      // `CanSaveFile`. The token check is the same gate the backend applies; failing here just
      // avoids a round trip that would be refused anyway.
      if (!selectedFile || isFileSaveBlocked || fileSaveToken === null) {
        return;
      }

      const isCurrent = capture();
      try {
        const result = await deviceSaveFile(
          deviceId,
          selectedFile.path,
          fileContent,
          fileSaveToken,
        );
        if (!isCurrent()) return;
        // 이 응답은 상태 문구만 바꾼다. 선택이 바뀐 뒤에 늦게 도착해도 새로 고른 파일의
        // 내용·저장 허가를 건드리지 않는다 — 문구에는 경로가 들어 있어 어느 파일의 결과인지
        // 읽을 수 있다.
        set({
          filesStatusMessage: result.success
            ? message("DeviceDetail_Files_Saved", { path: result.confirmedPath })
            : message("DeviceDetail_Files_SaveFailed", undefined, result.errorDetail),
        });
      } catch (err) {
        if (!isCurrent()) return;
        set({
          filesStatusMessage: message("DeviceDetail_Files_SaveFailed", undefined, toMessage(err)),
        });
      }
    },

    verifyFile: async (deviceId) => {
      const { selectedFile, fileContent } = get();
      // 저장이 막혀 있어도 검증은 할 수 있다 — 지금 편집기 내용이 장치와 같은지 확인하는 것이
      // 막힌 상태를 벗어날 유일한 수단이다.
      if (!selectedFile) {
        return;
      }

      const isCurrent = capture();
      try {
        const result = await deviceVerifyFile(deviceId, selectedFile.path, fileContent);
        if (!isCurrent()) return;
        if (result.success) {
          set({
            verificationResult: message(
              result.matched ? "DeviceDetail_Files_VerifyMatch" : "DeviceDetail_Files_VerifyMismatch",
            ),
            isVerificationDialogOpen: true,
          });
          return;
        }
        const failure = message("DeviceDetail_Files_VerifyFailed", undefined, result.errorDetail);
        set({
          verificationResult: failure,
          isVerificationDialogOpen: true,
          filesStatusMessage: failure,
        });
      } catch (err) {
        if (!isCurrent()) return;
        const failure = message("DeviceDetail_Files_VerifyFailed", undefined, toMessage(err));
        set({
          verificationResult: failure,
          isVerificationDialogOpen: true,
          filesStatusMessage: failure,
        });
      }
    },

    closeVerificationDialog: () => set({ isVerificationDialogOpen: false }),

    // ── Power tab ────────────────────────────────────────────────────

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
          powerStatusMessage: result.success
            ? null
            : message("DeviceDetail_Power_Refused", undefined, result.errorDetail),
        });
      } catch (err) {
        if (!isCurrent()) return;
        set({
          powerStatusMessage: message("DeviceDetail_Power_Failed", undefined, toMessage(err)),
        });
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
        if (device && isCurrent()) set({ device });
      } catch (err) {
        if (!isCurrent()) return;
        set({
          powerStatusMessage: message("DeviceDetail_Power_ClearErrorFailed", undefined, toMessage(err)),
        });
      }
    },
  };
});
