import { create } from "zustand";
import {
  deviceGetFile,
  deviceGetFiles,
  deviceGetMotorState,
  deviceGetMotors,
  deviceMotionCtrl,
  devicePing,
  deviceSaveFile,
  deviceVerifyFile,
  type MotionAction,
} from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { MotorDto } from "@/ipc/MotorDto";
import type { FileTreeNode } from "@/routes/device-detail/FilesTab/fileTree";

/**
 * Mirror of `acc_protocol::firmware::READ_FAILURE_SAVE_BLOCK_WARNING`, for the one failure the
 * backend never gets to judge: the IPC call itself throwing. Keep the two in step.
 */
const READ_FAILURE_SAVE_BLOCK_WARNING =
  "파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장이 차단됩니다.";

/** `RegisterLoadError(section, message)` — one line per failure, newline separated. */
function appendLoadError(current: string, message: string): string {
  const formatted = `Files: ${message}`;
  return current.trim() === "" ? formatted : `${current}\n${formatted}`;
}

interface DeviceDetailState {
  device: DeviceDto | null;
  motors: MotorDto[];
  isLoading: boolean;
  loadError: string;
  motorsStatusMessage: string;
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
  /** `RefreshMotorsAsync` — the manual "Refresh" button: both of the above in sequence. */
  refreshMotors: (deviceId: number) => Promise<void>;
  playMotion: (deviceId: number) => Promise<void>;
  stopMotion: (deviceId: number) => Promise<void>;
  pauseMotion: (deviceId: number) => Promise<void>;
  repeatPlayMotion: (deviceId: number) => Promise<void>;
  seekMotion: (deviceId: number, seconds: number) => Promise<void>;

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
  filesStatusMessage: string;
  /**
   * The token `device_save_file` demands, as issued by the load that read this file intact;
   * `null` whenever there is no such read. The backend refuses a save without it, so this is a
   * guard the UI cannot talk its way past — see `commands/files.rs`.
   */
  fileSaveToken: string | null;
  /** `VerificationResult`. */
  verificationResult: string;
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

const INITIAL_STATE = {
  device: null as DeviceDto | null,
  motors: [] as MotorDto[],
  isLoading: false,
  loadError: "",
  motorsStatusMessage: "",
  isMotorPollingEnabled: false,
  motorPollingIntervalMs: 1000,
  files: [] as FileEntryDto[],
  isFileLoading: false,
  filesStatusMessage: "",
  verificationResult: "",
  isVerificationDialogOpen: false,
  ...CLEARED_FILE_SELECTION,
};

export const useDeviceDetailStore = create<DeviceDetailState>((set, get) => {
  /** `PlayMotionAsync`/`StopMotionAsync`/`PauseMotionAsync`/`RepeatPlayMotionAsync`/
   *  `SeekMotionAsync` — all fire-and-mostly-forget, matching the view model's blanket catch. */
  const applyMotion = async (deviceId: number, action: MotionAction, timeSeconds?: number) => {
    try {
      const device = await deviceMotionCtrl(deviceId, action, timeSeconds);
      if (device) set({ device });
    } catch {
      // No Tauri backend, or the device stopped answering — nothing to show for a single
      // fire-and-forget command; the next status refresh will reflect reality.
    }
  };

  return {
    ...INITIAL_STATE,

    reset: () => set({ ...INITIAL_STATE }),

    loadDevice: async (deviceId) => {
      set({ isLoading: true, loadError: "" });
      try {
        const device = await devicePing(deviceId);
        set({
          device,
          isLoading: false,
          loadError: device ? "" : "Device not found",
        });
      } catch (err) {
        set({
          isLoading: false,
          loadError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    setMotorPollingEnabled: (enabled) => set({ isMotorPollingEnabled: enabled }),

    // `OnMotorPollingIntervalMsChanged`'s lower clamp; the combo box never offers anything below
    // 250, so this only guards a hand-built call (e.g. from a test).
    setMotorPollingIntervalMs: (ms) => set({ motorPollingIntervalMs: Math.max(ms, 100) }),

    fetchMotors: async (deviceId) => {
      try {
        const motors = await deviceGetMotors(deviceId);
        set({
          motors,
          motorsStatusMessage:
            motors.length === 0 ? "No motors found." : `Loaded ${motors.length} motors.`,
        });
      } catch (err) {
        set({ motorsStatusMessage: err instanceof Error ? err.message : String(err) });
      }
    },

    pollMotorState: async (deviceId) => {
      try {
        const motors = await deviceGetMotorState(deviceId, get().motors);
        set({ motors });
      } catch {
        // Polling ticks stay silent on failure, matching `updateStatusMessage: false`.
      }
    },

    refreshMotors: async (deviceId) => {
      await get().fetchMotors(deviceId);
      await get().pollMotorState(deviceId);
    },

    playMotion: (deviceId) => applyMotion(deviceId, "Play"),
    stopMotion: (deviceId) => applyMotion(deviceId, "Stop"),
    pauseMotion: (deviceId) => applyMotion(deviceId, "Pause"),
    repeatPlayMotion: (deviceId) => applyMotion(deviceId, "RepeatPlay"),
    seekMotion: (deviceId, seconds) => applyMotion(deviceId, "Seek", seconds),

    fetchFiles: async (deviceId, announceRefresh = false) => {
      set({
        isFileLoading: true,
        ...(announceRefresh
          ? { filesStatusMessage: "Refreshing file list...", loadError: "" }
          : {}),
      });

      try {
        const listing = await deviceGetFiles(deviceId);
        // `SetFilesFailure` only reports: a listing that did not arrive says nothing about any
        // file, so the tree, the open file and its save authorization all stay as they were.
        if (!listing.success) {
          set({
            isFileLoading: false,
            filesStatusMessage: listing.statusMessage,
            loadError: appendLoadError(get().loadError, listing.errorDetail),
          });
          return;
        }

        const device = get().device;
        set({
          isFileLoading: false,
          files: listing.entries,
          filesStatusMessage: listing.statusMessage,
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
        const message = err instanceof Error ? err.message : String(err);
        set({
          isFileLoading: false,
          filesStatusMessage: `Failed to load files: ${message}`,
          loadError: appendLoadError(get().loadError, message),
        });
      }
    },

    selectFile: async (deviceId, node) => {
      // **안전 로직 — 회귀 금지.** 선택이 바뀌는 순간 이전 파일의 내용과 저장 허가를 버리고,
      // 이 파일의 로드가 돌아올 때까지 저장을 막는다. C# 은 이전 내용을 남겨둬서, 응답을
      // 기다리는 사이에 저장하면 새로 고른 파일이 이전 파일의 내용으로 덮어써졌다.
      set({
        ...CLEARED_FILE_SELECTION,
        selectedFile: node,
        isFileSaveBlocked: true,
        isFileLoading: true,
        loadError: "",
      });

      try {
        const result = await deviceGetFile(deviceId, node.path, node.size);
        // 응답을 기다리는 동안 선택이 바뀌었으면 다른 파일의 상태를 덮어쓰지 않는다
        // (`if (!ReferenceEquals(SelectedFile, file)) return;`).
        if (get().selectedFile?.path !== node.path) {
          return;
        }

        set({
          isFileLoading: false,
          fileContent: result.content,
          isFileSaveBlocked: result.isSaveBlocked,
          fileSaveBlockWarning: result.saveBlockWarning,
          fileSaveToken: result.saveToken,
          filesStatusMessage: result.statusMessage,
          loadError:
            result.errorDetail === ""
              ? get().loadError
              : appendLoadError(get().loadError, result.errorDetail),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (get().selectedFile?.path !== node.path) {
          return;
        }

        // 읽지 못한 것은 읽지 못한 것이다 — 저장을 막는다.
        set({
          isFileLoading: false,
          isFileSaveBlocked: true,
          fileSaveBlockWarning: READ_FAILURE_SAVE_BLOCK_WARNING,
          fileSaveToken: null,
          filesStatusMessage: `Failed to load file content: ${message}`,
          loadError: appendLoadError(get().loadError, message),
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

      set({ loadError: "" });
      try {
        const result = await deviceSaveFile(
          deviceId,
          selectedFile.path,
          fileContent,
          fileSaveToken,
        );
        // 이 응답은 상태 문구만 바꾼다. 선택이 바뀐 뒤에 늦게 도착해도 새로 고른 파일의
        // 내용·저장 허가를 건드리지 않는다 — 문구에는 경로가 들어 있어 어느 파일의 결과인지
        // 읽을 수 있다.
        set({
          filesStatusMessage: result.statusMessage,
          loadError: result.success
            ? get().loadError
            : appendLoadError(get().loadError, result.errorDetail),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set({
          filesStatusMessage: `Failed to save file: ${message}`,
          loadError: appendLoadError(get().loadError, message),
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

      set({ loadError: "" });
      try {
        const result = await deviceVerifyFile(deviceId, selectedFile.path, fileContent);
        set({
          verificationResult: result.resultMessage,
          isVerificationDialogOpen: true,
          filesStatusMessage: result.success
            ? get().filesStatusMessage
            : `Verification failed: ${result.errorDetail}`,
          loadError: result.success
            ? get().loadError
            : appendLoadError(get().loadError, result.errorDetail),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        set({
          verificationResult: `Verification failed: ${message}`,
          isVerificationDialogOpen: true,
          filesStatusMessage: `Verification failed: ${message}`,
          loadError: appendLoadError(get().loadError, message),
        });
      }
    },

    closeVerificationDialog: () => set({ isVerificationDialogOpen: false }),
  };
});
