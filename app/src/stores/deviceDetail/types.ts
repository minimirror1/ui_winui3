import type { StateCreator } from "zustand";
import type { PowerAction } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { McuRebootOutcome } from "@/ipc/McuRebootOutcome";
import type { MotorDto } from "@/ipc/MotorDto";
import type { DetailMessage } from "@/lib/detailMessage";
import type { FileTreeNode } from "@/routes/device-detail/FilesTab/fileTreeModel";

/** The page's device, its load, and the per-device reset. */
export interface CoreSlice {
  device: DeviceDto | null;
  isLoading: boolean;
  /**
   * `RegisterLoadError`, split per section so each alert can offer its own retry. Each holds the
   * latest failure of that section's loader (`loadDevice`/`fetchMotors`/`fetchFiles`) and is
   * cleared when that loader runs again and succeeds.
   */
  deviceLoadError: DetailMessage | null;

  /** `PingDeviceAsync` for the detail page — the dashboard's `DeviceDto` lacks the motor/address
   *  fields this page needs, so the page re-pings rather than reusing the dashboard's copy. */
  loadDevice: (deviceId: number) => Promise<void>;
  /**
   * Merges a `device://status-changed` DTO into `device`, only if it is the loaded one.
   * `motionDataCount` stays: it comes from the file listing, not from a status.
   */
  applyLiveStatus: (device: DeviceDto) => void;
  reset: () => void;
}

/** Motors grid and motion control. */
export interface MotionSlice {
  motors: MotorDto[];
  motorsLoadError: DetailMessage | null;
  motorsStatusMessage: DetailMessage | null;
  /** `IsMotorPollingEnabled` — the grid's polling toggle. */
  isMotorPollingEnabled: boolean;
  /** `MotorPollingIntervalMs`, default `1000` as in the view model. */
  motorPollingIntervalMs: number;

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
}

export type SaveFileResult = { ok: true } | { ok: false; message: DetailMessage | null };

/** Files tab. */
export interface FilesSlice {
  filesLoadError: DetailMessage | null;
  /** `Files` — the flat GET_FILES listing; `buildFileTree` restores the tree from it. */
  files: FileEntryDto[];
  /** `SelectedFile`. The path is the identity here, as it is for the device and the save guard. */
  selectedFile: FileTreeNode | null;
  /** `FileContent` — the editor's text, which is what Save/Verify send. */
  fileContent: string;
  /** The GET_FILES listing is in flight — the tree takes no selection meanwhile. */
  isListLoading: boolean;
  /** A single file's GET_FILE read is in flight. */
  isFileLoading: boolean;
  /**
   * How many Saves/Verifies are waiting on the device. A count, not a flag: the two can overlap,
   * and the first to finish must not report the other as done. Read it through
   * `selectIsFileOperationRunning`.
   */
  fileOperationsInFlight: number;
  /** `IsFileSaveBlocked` — `CanSaveFile` is its inverse. */
  isFileSaveBlocked: boolean;
  /** `FileSaveBlockWarning` — why saving is blocked (truncated / unreadable); `null` when it is not. */
  fileSaveBlockWarning: DetailMessage | null;
  /** `FilesStatusMessage`. */
  filesStatusMessage: DetailMessage | null;
  /**
   * The token `device_save_file` demands, as issued by the load that read this file intact;
   * `null` whenever there is no such read. The backend refuses a save without it, so this is a
   * guard the UI cannot talk its way past — see `commands/files.rs`.
   */
  fileSaveToken: string | null;
  /**
   * What the device holds for the open file, as the last intact read (or successful save) left it —
   * the baseline the save compare dialog diffs against. `null` without such a read; a PC load does
   * not touch it.
   */
  fileOriginalContent: string | null;
  /** When `fileOriginalContent` was read (or saved), as `Date.now()` milliseconds. */
  fileReadAt: number | null;
  /** `VerificationResult`. */
  verificationResult: DetailMessage | null;
  /** `IsVerificationDialogOpen`. */
  isVerificationDialogOpen: boolean;

  /** `LoadFilesForDeviceAsync` — GET_FILES, then clear the selection as the view model does. */
  fetchFiles: (deviceId: number, announceRefresh?: boolean) => Promise<void>;
  /** `OnSelectedFileChanged` → `LoadFileContentAsync`. */
  selectFile: (deviceId: number, node: FileTreeNode) => Promise<void>;
  setFileContent: (content: string) => void;
  /**
   * `SaveFileAsync`. Also returns the outcome so the compare dialog can close on success or show
   * the failure inline; `message` is `null` when the save was not attempted (no file / blocked).
   */
  saveFile: (deviceId: number) => Promise<SaveFileResult>;
  /** `VerifyFileAsync`. */
  verifyFile: (deviceId: number) => Promise<void>;
  closeVerificationDialog: () => void;
}

/**
 * One CMD_REBOOT: `sending` until the device acknowledges it, `waiting` until it answers again.
 * `failed` is the command itself failing (no port, IPC); the rest are Rust's own outcomes.
 */
export type McuRebootState =
  | { step: "sending" | "waiting" }
  | { step: "done"; outcome: McuRebootOutcome | "failed"; detail: string };

/**
 * Power tab.
 *
 * **안전 로직 — 회귀 금지** (`docs/migration-plan.md` R3). These fields only *mirror* the
 * relay's unlocked state; the state that decides whether a POWER_CTRL reaches the device
 * lives in Rust (`commands/power.rs`, `acc_protocol::relay::RelayUnlockGuard`). Getting them
 * wrong can leave a stale button enabled — it cannot switch a relay.
 */
export interface PowerSlice {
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
  /** The MCU reboot in progress, or how the last one ended; `null` before the first. */
  mcuReboot: McuRebootState | null;

  /** `OnRelayUnlocked` — a completed slide. Registers the unlock with the backend first. */
  unlockRelay: (deviceId: number) => Promise<void>;
  /** `LockRelay` — auto-lock reached, device changed, or the Power tab was left. */
  lockRelay: (deviceId: number) => Promise<void>;
  /** The 1s countdown tick (`docs/architecture.md` §9 timer 11); locks once it reaches 0. */
  tickRelayAutoLock: (deviceId: number) => void;
  /** `SetPowerOnAsync`/`SetPowerOffAsync`, including their `CanExecute` guards. */
  setPower: (deviceId: number, action: PowerAction) => Promise<void>;
  /** CMD_REBOOT, behind the relay's unlock. Resolves when the device is back or given up on. */
  rebootMcu: (deviceId: number) => Promise<void>;
  /** The device acknowledged the reboot: from here on it is a wait for its return. */
  mcuRebootAccepted: () => void;
  /** `ClearErrorAsync` + `CanClearError`. */
  clearDeviceError: (deviceId: number) => Promise<void>;
}

export type DeviceDetailState = CoreSlice & MotionSlice & FilesSlice & PowerSlice;

/** One slice of the single store; every slice reads and writes the whole state. */
export type DeviceDetailSlice<T> = StateCreator<DeviceDetailState, [], [], T>;
