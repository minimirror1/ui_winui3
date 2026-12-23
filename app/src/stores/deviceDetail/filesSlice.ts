import { deviceGetFile, deviceGetFiles, deviceSaveFile, deviceVerifyFile } from "@/ipc/device";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import { detailMessage as message, type DetailMessage } from "@/lib/detailMessage";
import {
  READ_FAILURE_WARNING,
  listingStatus,
  loadSaveBlockWarning,
  loadStatus,
  saveStatus,
  verifyResult,
} from "@/routes/device-detail/FilesTab/fileOutcomeText";
import type { FileTreeNode } from "@/routes/device-detail/FilesTab/fileTreeModel";
import { useDeviceStore } from "@/stores/deviceStore";
import { capture, toMessage } from "./helpers";
import type { DeviceDetailSlice, DeviceDetailState, FilesSlice } from "./types";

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
  fileSaveBlockWarning: null as DetailMessage | null,
  fileOriginalContent: null as string | null,
  fileReadAt: null as number | null,
};

export const FILES_INITIAL = {
  filesLoadError: null as DetailMessage | null,
  files: [] as FileEntryDto[],
  isListLoading: false,
  isFileLoading: false,
  fileOperationsInFlight: 0,
  filesStatusMessage: null as DetailMessage | null,
  verificationResult: null as DetailMessage | null,
  isVerificationDialogOpen: false,
  ...CLEARED_FILE_SELECTION,
};

/** A Save or Verify is waiting on the device — the Files tab's Refresh stays off meanwhile. */
export const selectIsFileOperationRunning = (state: DeviceDetailState) =>
  state.fileOperationsInFlight > 0;

export const createFilesSlice: DeviceDetailSlice<FilesSlice> = (set, get) => ({
  ...FILES_INITIAL,

  fetchFiles: async (deviceId, announceRefresh = false) => {
    const isCurrent = capture();
    set({
      isListLoading: true,
      ...(announceRefresh
        ? { filesStatusMessage: message("DeviceDetail_Files_Refreshing"), filesLoadError: null }
        : {}),
    });

    try {
      const listing = await deviceGetFiles(deviceId);
      // A real count even if the user has since left this device — the dashboard card reads it.
      if (listing.success) {
        useDeviceStore.getState().noteMotionDataCount(deviceId, listing.motionDataCount);
      }
      if (!isCurrent()) return;
      // `SetFilesFailure` only reports: a listing that did not arrive says nothing about any
      // file, so the tree, the open file and its save authorization all stay as they were.
      if (!listing.success) {
        const failure = listingStatus(listing);
        set({ isListLoading: false, filesStatusMessage: failure, filesLoadError: failure });
        return;
      }

      const device = get().device;
      set({
        isListLoading: false,
        files: listing.entries,
        filesStatusMessage: listingStatus(listing),
        filesLoadError: null,
        ...CLEARED_FILE_SELECTION,
        // `ApplyMotionFileSummary` — the listing is where Data Points comes from. Unlike the
        // legacy port it no longer zeroes total duration / created-at: those belong to the
        // device status, and a zero total pinned the seek slider at `max=0`.
        device: device ? { ...device, motionDataCount: listing.motionDataCount } : device,
      });
    } catch (err) {
      if (!isCurrent()) return;
      const failure = message("DeviceDetail_Files_LoadFailed", undefined, toMessage(err));
      set({ isListLoading: false, filesStatusMessage: failure, filesLoadError: failure });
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
        // The backend's `saveBlockWarning` is a fixed Korean sentence; the outcome code and
        // byte counts rebuild it in the UI language.
        fileSaveBlockWarning: loadSaveBlockWarning(result),
        fileSaveToken: result.saveToken,
        // The compare dialog's baseline: only an intact read says what the device holds.
        fileOriginalContent: result.isSaveBlocked ? null : result.content,
        fileReadAt: result.isSaveBlocked ? null : Date.now(),
        filesStatusMessage: loadStatus(result, node.path),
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
        fileSaveBlockWarning: READ_FAILURE_WARNING,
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
      return { ok: false, message: null };
    }

    const isCurrent = capture();
    set((state) => ({ fileOperationsInFlight: state.fileOperationsInFlight + 1 }));
    try {
      const result = await deviceSaveFile(deviceId, selectedFile.path, fileContent, fileSaveToken);
      const status = saveStatus(result, selectedFile.path);
      const saved = status.key === "DeviceDetail_Files_Saved";
      if (!isCurrent()) return saved ? { ok: true } : { ok: false, message: status };
      // 이 응답은 상태 문구만 바꾼다. 선택이 바뀐 뒤에 늦게 도착해도 새로 고른 파일의
      // 내용·저장 허가를 건드리지 않는다 — 문구에는 경로가 들어 있어 어느 파일의 결과인지
      // 읽을 수 있다. 비교 기준(원본)은 같은 파일이 아직 열려 있을 때만 보낸 내용으로 바꾼다.
      set(
        saved && get().selectedFile?.path === selectedFile.path
          ? { filesStatusMessage: status, fileOriginalContent: fileContent, fileReadAt: Date.now() }
          : { filesStatusMessage: status },
      );
      return saved ? { ok: true } : { ok: false, message: status };
    } catch (err) {
      const failure = message("DeviceDetail_Files_SaveFailed", undefined, toMessage(err));
      if (isCurrent()) set({ filesStatusMessage: failure });
      return { ok: false, message: failure };
    } finally {
      // `reset()` already zeroed the count for the next device; only this device's own
      // operation may take itself off it.
      if (isCurrent())
        set((state) => ({ fileOperationsInFlight: state.fileOperationsInFlight - 1 }));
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
    set((state) => ({ fileOperationsInFlight: state.fileOperationsInFlight + 1 }));
    try {
      const result = await deviceVerifyFile(deviceId, selectedFile.path, fileContent);
      if (!isCurrent()) return;
      if (result.success) {
        set({ verificationResult: verifyResult(result), isVerificationDialogOpen: true });
        return;
      }
      const failure = verifyResult(result);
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
    } finally {
      // `reset()` already zeroed the count for the next device; only this device's own
      // operation may take itself off it.
      if (isCurrent())
        set((state) => ({ fileOperationsInFlight: state.fileOperationsInFlight - 1 }));
    }
  },

  closeVerificationDialog: () => set({ isVerificationDialogOpen: false }),
});
