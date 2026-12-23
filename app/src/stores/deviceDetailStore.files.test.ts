import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deviceGetFile, deviceGetFiles, deviceSaveFile, deviceVerifyFile } from "@/ipc/device";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { FileListingDto } from "@/ipc/FileListingDto";
import type { GetFileDto } from "@/ipc/GetFileDto";
import type { FileTreeNode } from "@/routes/device-detail/FilesTab/fileTreeModel";
import { deferred, makeDevice } from "@/test/fixtures";
import { selectIsFileOperationRunning, useDeviceDetailStore } from "./deviceDetailStore";
import { useDeviceStore } from "./deviceStore";

vi.mock("@/ipc/device");

const getFiles = vi.mocked(deviceGetFiles);
const getFile = vi.mocked(deviceGetFile);
const saveFile = vi.mocked(deviceSaveFile);
const verifyFile = vi.mocked(deviceVerifyFile);

const DEVICE_ID = 3;

function node(path: string, size = 12): FileTreeNode {
  return {
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    isDirectory: false,
    size,
    children: [],
  };
}

const FILE_A = node("Setting/MT_ST.TXT");
const FILE_ENTRY: FileEntryDto = {
  name: "MT_ST.TXT",
  path: "Setting/MT_ST.TXT",
  isDirectory: false,
  parentIndex: -1,
  size: 12,
};
const FILE_B = node("Setting/MT_RP.TXT");

/** An intact read — the only shape that carries a save token. */
function intactRead(path: string, content: string, token = `token:${path}`): GetFileDto {
  return {
    success: true,
    path,
    content,
    receivedBytes: content.length,
    deviceFileSize: content.length,
    isTruncated: false,
    isSaveBlocked: false,
    saveBlockWarning: "",
    statusMessage: `Loaded file: ${path}`,
    errorDetail: "",
    saveToken: token,
  };
}

/** `evaluate_get_file_response` on a device that cut the content short: OK status, no token. */
function truncatedRead(path: string): GetFileDto {
  return {
    success: true,
    path,
    content: "A".repeat(511),
    receivedBytes: 511,
    deviceFileSize: 1120,
    isTruncated: true,
    isSaveBlocked: true,
    saveBlockWarning: "장치가 파일을 잘라서 보냈습니다. 1120바이트 중 511바이트만 수신했습니다.",
    statusMessage: `Loaded file: ${path}`,
    errorDetail: "",
    saveToken: null,
  };
}

/** A read that never produced content — nothing is known about the device's copy. */
function failedRead(): GetFileDto {
  return {
    success: false,
    path: "",
    content: "",
    receivedBytes: 0,
    deviceFileSize: 1120,
    isTruncated: false,
    isSaveBlocked: true,
    saveBlockWarning: "파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장이 차단됩니다.",
    statusMessage: "Failed to load file content: No response from device.",
    errorDetail: "No response from device.",
    saveToken: null,
  };
}

function listing(entries: FileEntryDto[], motionDataCount = 0): FileListingDto {
  return {
    success: true,
    entries,
    statusMessage: `Loaded ${entries.length} file entries.`,
    errorDetail: "",
    motionDataCount,
  };
}

const store = () => useDeviceDetailStore.getState();

/** Puts the store in "file A was read intact, Save is enabled" — the only state Save works from. */
async function loadIntact(file: FileTreeNode, content = "Value=1100") {
  getFile.mockResolvedValueOnce(intactRead(file.path, content));
  await store().selectFile(DEVICE_ID, file);
}

describe("deviceDetailStore — files", () => {
  beforeEach(() => {
    getFiles.mockReset();
    getFile.mockReset();
    saveFile.mockReset();
    verifyFile.mockReset();
    saveFile.mockResolvedValue({
      success: true,
      statusMessage: "Saved file: Setting/MT_ST.TXT",
      errorDetail: "",
      confirmedPath: "Setting/MT_ST.TXT",
    });
  });

  afterEach(() => {
    store().reset();
  });

  // ── 안전 로직 1: 잘림 차단 ─────────────────────────────────────────

  describe("truncation blocks saving", () => {
    it("blocks the save and shows the device's own numbers when the content was cut short", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));

      await store().selectFile(DEVICE_ID, FILE_A);

      expect(store().isFileSaveBlocked).toBe(true);
      expect(store().fileSaveBlockWarning).toEqual({
        key: "DeviceDetail_Files_TruncatedWarning",
        params: { deviceFileSize: 1120, receivedBytes: 511 },
      });
      expect(store().fileSaveToken).toBeNull();
    });

    it("still shows what did arrive — only writing back is refused", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));

      await store().selectFile(DEVICE_ID, FILE_A);

      expect(store().fileContent).toHaveLength(511);
    });

    it("sends nothing to the device when a truncated file is saved anyway", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));
      await store().selectFile(DEVICE_ID, FILE_A);

      await store().saveFile(DEVICE_ID);

      expect(saveFile).not.toHaveBeenCalled();
    });

    it("passes the listing's size, not a measurement of the content, as the truncation input", async () => {
      // 절단 판정의 입력은 와이어 `content_len` 과 목록이 보고한 크기뿐이다. 프런트엔드가
      // 길이를 다시 재서 판정에 끼어들 여지를 두지 않는다.
      getFile.mockResolvedValueOnce(intactRead(FILE_A.path, "Value=1100"));

      await store().selectFile(DEVICE_ID, node("Setting/MT_ST.TXT", 1120));

      expect(getFile).toHaveBeenCalledWith(DEVICE_ID, "Setting/MT_ST.TXT", 1120);
    });
  });

  // ── 안전 로직 2: 읽기 실패 차단 ────────────────────────────────────

  describe("a failed read blocks saving", () => {
    it("blocks the save and reports the failure when the device did not answer", async () => {
      getFile.mockResolvedValueOnce(failedRead());

      await store().selectFile(DEVICE_ID, FILE_A);

      expect(store().isFileSaveBlocked).toBe(true);
      expect(store().fileSaveToken).toBeNull();
      expect(store().fileContent).toBe("");
      expect(store().filesStatusMessage).toEqual({
        key: "DeviceDetail_Files_FileLoadFailed",
        detail: "No response from device.",
      });
      // A file-content failure is reported in the Files tab, not as the listing's section alert.
      expect(store().filesLoadError).toBeNull();
    });

    it("blocks the save when the IPC call itself throws", async () => {
      getFile.mockRejectedValueOnce(new Error("Not connected to a serial port"));

      await store().selectFile(DEVICE_ID, FILE_A);

      expect(store().isFileSaveBlocked).toBe(true);
      expect(store().fileSaveToken).toBeNull();
      expect(store().fileSaveBlockWarning).toEqual({ key: "DeviceDetail_Files_ReadFailureWarning" });
    });

    it("sends nothing to the device after a failed read", async () => {
      getFile.mockResolvedValueOnce(failedRead());
      await store().selectFile(DEVICE_ID, FILE_A);

      await store().saveFile(DEVICE_ID);

      expect(saveFile).not.toHaveBeenCalled();
    });

    it("does not let the previous file's token survive a failed read", async () => {
      await loadIntact(FILE_A);
      expect(store().fileSaveToken).not.toBeNull();

      getFile.mockResolvedValueOnce(failedRead());
      await store().selectFile(DEVICE_ID, FILE_B);

      expect(store().fileSaveToken).toBeNull();
      await store().saveFile(DEVICE_ID);
      expect(saveFile).not.toHaveBeenCalled();
    });
  });

  // ── 안전 로직 3: 선택 변경 경합 ────────────────────────────────────

  describe("a selection change is not clobbered by an in-flight request", () => {
    it("blocks the save from the moment the selection changes until that file is read", async () => {
      await loadIntact(FILE_A);

      const pending = deferred<GetFileDto>();
      getFile.mockReturnValueOnce(pending.promise);
      const loadB = store().selectFile(DEVICE_ID, FILE_B);

      expect(store().selectedFile?.path).toBe(FILE_B.path);
      expect(store().fileContent).toBe("");
      expect(store().isFileSaveBlocked).toBe(true);
      expect(store().fileSaveToken).toBeNull();

      pending.resolve(intactRead(FILE_B.path, "Value=1000"));
      await loadB;
    });

    it("discards a load that lands after the user picked another file", async () => {
      const slowA = deferred<GetFileDto>();
      getFile.mockReturnValueOnce(slowA.promise);
      const loadA = store().selectFile(DEVICE_ID, FILE_A);

      const slowB = deferred<GetFileDto>();
      getFile.mockReturnValueOnce(slowB.promise);
      const loadB = store().selectFile(DEVICE_ID, FILE_B);

      slowA.resolve(intactRead(FILE_A.path, "A's content"));
      await loadA;

      expect(store().selectedFile?.path).toBe(FILE_B.path);
      expect(store().fileContent).toBe("");
      expect(store().fileSaveToken).toBeNull();
      expect(store().isFileSaveBlocked).toBe(true);

      slowB.resolve(intactRead(FILE_B.path, "B's content"));
      await loadB;

      expect(store().fileContent).toBe("B's content");
      expect(store().fileSaveToken).toBe(`token:${FILE_B.path}`);
    });

    it("does not let a late failure block the file the user moved on to", async () => {
      const slowA = deferred<GetFileDto>();
      getFile.mockReturnValueOnce(slowA.promise);
      const loadA = store().selectFile(DEVICE_ID, FILE_A);

      getFile.mockResolvedValueOnce(intactRead(FILE_B.path, "B's content"));
      await store().selectFile(DEVICE_ID, FILE_B);

      slowA.resolve(failedRead());
      await loadA;

      expect(store().isFileSaveBlocked).toBe(false);
      expect(store().fileContent).toBe("B's content");
      expect(store().filesStatusMessage).toEqual({
        key: "DeviceDetail_Files_FileLoaded",
        params: { path: FILE_B.path },
      });
    });

    it("never writes the selected file with another file's content", async () => {
      // 경합의 본질. A 를 읽은 뒤 저장을 걸고, 응답을 기다리는 동안 B 로 옮긴다. 저장은 호출
      // 시점의 경로·내용·토큰으로 나갔고, 돌아온 응답은 B 의 상태를 건드리지 않는다.
      await loadIntact(FILE_A, "A's content");

      const pendingSave = deferred<Awaited<ReturnType<typeof deviceSaveFile>>>();
      saveFile.mockReturnValueOnce(pendingSave.promise);
      const saving = store().saveFile(DEVICE_ID);

      const pendingB = deferred<GetFileDto>();
      getFile.mockReturnValueOnce(pendingB.promise);
      const loadB = store().selectFile(DEVICE_ID, FILE_B);

      pendingSave.resolve({
        success: true,
        statusMessage: `Saved file: ${FILE_A.path}`,
        errorDetail: "",
        confirmedPath: FILE_A.path,
      });
      await saving;

      expect(saveFile).toHaveBeenCalledWith(
        DEVICE_ID,
        FILE_A.path,
        "A's content",
        "token:" + FILE_A.path,
      );
      expect(store().selectedFile?.path).toBe(FILE_B.path);
      expect(store().fileContent).toBe("");
      expect(store().fileSaveToken).toBeNull();
      expect(store().isFileSaveBlocked).toBe(true);

      pendingB.resolve(intactRead(FILE_B.path, "B's content"));
      await loadB;
    });
  });

  // ── 저장 허가 토큰 ─────────────────────────────────────────────────

  describe("save authorization", () => {
    it("saves the editor's text verbatim — CRLF normalization belongs to the backend", async () => {
      // `<textarea>` 의 value 는 사양상 LF 로 정규화되어 올라온다. 장치가 쓰는 CRLF 로
      // 되돌리는 일은 `normalize_line_endings_for_device` 가 하므로, 여기서 손대면 두 번
      // 변환된다.
      await loadIntact(FILE_A, "a\r\nb");
      store().setFileContent("a\nb\nc");

      await store().saveFile(DEVICE_ID);

      expect(saveFile).toHaveBeenCalledWith(
        DEVICE_ID,
        FILE_A.path,
        "a\nb\nc",
        `token:${FILE_A.path}`,
      );
    });

    it("refuses to save a file that was never opened", async () => {
      await store().saveFile(DEVICE_ID);

      expect(saveFile).not.toHaveBeenCalled();
    });

    it("drops the token when the listing is reloaded", async () => {
      await loadIntact(FILE_A);
      getFiles.mockResolvedValueOnce(listing([]));

      await store().fetchFiles(DEVICE_ID, true);

      expect(store().selectedFile).toBeNull();
      expect(store().fileContent).toBe("");
      expect(store().fileSaveToken).toBeNull();
      await store().saveFile(DEVICE_ID);
      expect(saveFile).not.toHaveBeenCalled();
    });

    it("reports a save the device refused", async () => {
      await loadIntact(FILE_A);
      saveFile.mockResolvedValueOnce({
        success: false,
        statusMessage: "Failed to save file: invalid device response.",
        errorDetail: "invalid device response.",
        confirmedPath: "",
      });

      await store().saveFile(DEVICE_ID);

      expect(store().filesStatusMessage).toEqual({
        key: "DeviceDetail_Files_SaveFailed",
        detail: "invalid device response.",
      });
      expect(store().filesLoadError).toBeNull();
    });
  });

  // ── 검증 ──────────────────────────────────────────────────────────

  describe("verification", () => {
    it("opens the dialog with the device's verdict", async () => {
      await loadIntact(FILE_A);
      verifyFile.mockResolvedValueOnce({
        success: true,
        matched: true,
        resultMessage: "Content Matches Device",
        errorDetail: "",
      });

      await store().verifyFile(DEVICE_ID);

      expect(store().isVerificationDialogOpen).toBe(true);
      expect(store().verificationResult).toEqual({ key: "DeviceDetail_Files_VerifyMatch" });
      store().closeVerificationDialog();
      expect(store().isVerificationDialogOpen).toBe(false);
    });

    it("verifies a blocked file too — that is how a truncated read gets resolved", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));
      await store().selectFile(DEVICE_ID, FILE_A);
      verifyFile.mockResolvedValueOnce({
        success: true,
        matched: false,
        resultMessage: "Content Mismatch",
        errorDetail: "",
      });

      await store().verifyFile(DEVICE_ID);

      expect(verifyFile).toHaveBeenCalled();
      expect(store().verificationResult).toEqual({ key: "DeviceDetail_Files_VerifyMismatch" });
      expect(store().isFileSaveBlocked).toBe(true);
    });

    it("reports a verification that could not be carried out", async () => {
      await loadIntact(FILE_A);
      verifyFile.mockResolvedValueOnce({
        success: false,
        matched: false,
        resultMessage: "Verification failed: No response from device.",
        errorDetail: "No response from device.",
      });

      await store().verifyFile(DEVICE_ID);

      const failure = {
        key: "DeviceDetail_Files_VerifyFailed",
        detail: "No response from device.",
      };
      expect(store().verificationResult).toEqual(failure);
      expect(store().filesStatusMessage).toEqual(failure);
    });
  });

  // ── 목록 ──────────────────────────────────────────────────────────

  describe("the listing", () => {
    it("feeds Data Points from the listing and keeps the status-owned total time / created-at", async () => {
      // 목록은 데이터 포인트만 바꾼다. 총 재생시간·생성일은 장치 상태가 주는 값이라 그대로
      // 둔다 — 0 으로 지우면 상세 화면의 탐색 슬라이더가 max=0 에 묶였다 (V3).
      useDeviceDetailStore.setState({
        device: makeDevice({
          id: DEVICE_ID,
          name: "Dino",
          statusMessage: "Ready",
          motionTotalTimeMs: 120_000,
          motionState: "Stopped",
          cardStatus: "Ready",
          motorCount: 2,
          motionCreatedAt: "2026-09-23T10:00:00+09:00",
        }),
      });
      getFiles.mockResolvedValueOnce(listing([], 6));

      await store().fetchFiles(DEVICE_ID);

      expect(store().device?.motionDataCount).toBe(6);
      expect(store().device?.motionTotalTimeMs).toBe(120_000);
      expect(store().device?.motionCreatedAt).toBe("2026-09-23T10:00:00+09:00");
    });

    it("puts the listed motion count on the dashboard card, even after leaving the device", async () => {
      const card = () => useDeviceStore.getState().devices[DEVICE_ID];
      useDeviceStore.setState({
        devices: { [DEVICE_ID]: makeDevice({ id: DEVICE_ID, motionDataCount: null }) },
      });
      const pending = deferred<FileListingDto>();
      getFiles.mockReturnValueOnce(pending.promise);

      const fetching = store().fetchFiles(DEVICE_ID);
      store().reset();
      pending.resolve(listing([], 6));
      await fetching;

      expect(card().motionDataCount).toBe(6);

      // A listing that failed says nothing about the count.
      getFiles.mockResolvedValueOnce({ ...listing([]), success: false });
      await store().fetchFiles(DEVICE_ID);
      expect(card().motionDataCount).toBe(6);

      useDeviceStore.setState({ devices: {} });
    });

    it("reports a listing the device refused without throwing away the open file", async () => {
      // `SetFilesFailure` 는 보고만 한다 — 도착하지 않은 목록은 어떤 파일에 대해서도 말해주는
      // 바가 없으므로 트리·선택·저장 허가를 건드릴 이유가 없다.
      getFiles.mockResolvedValueOnce(listing([FILE_ENTRY]));
      await store().fetchFiles(DEVICE_ID);
      await loadIntact(FILE_A);

      getFiles.mockResolvedValueOnce({
        success: false,
        entries: [],
        statusMessage: "Failed to load files: No response from device.",
        errorDetail: "No response from device.",
        motionDataCount: 0,
      });
      await store().fetchFiles(DEVICE_ID, true);

      const failure = {
        key: "DeviceDetail_Files_LoadFailed",
        detail: "No response from device.",
      };
      expect(store().filesStatusMessage).toEqual(failure);
      expect(store().filesLoadError).toEqual(failure);
      expect(store().motorsLoadError).toBeNull();
      expect(store().files).toHaveLength(1);
      expect(store().selectedFile?.path).toBe(FILE_A.path);
      expect(store().fileSaveToken).toBe(`token:${FILE_A.path}`);
    });

    it("announces a manual refresh and clears the previous errors", async () => {
      useDeviceDetailStore.setState({
        filesLoadError: { key: "DeviceDetail_Files_LoadFailed", detail: "stale" },
      });
      const pending = deferred<FileListingDto>();
      getFiles.mockReturnValueOnce(pending.promise);

      const refreshing = store().fetchFiles(DEVICE_ID, true);
      expect(store().filesStatusMessage).toEqual({ key: "DeviceDetail_Files_Refreshing" });
      expect(store().filesLoadError).toBeNull();
      expect(store().isListLoading).toBe(true);

      pending.resolve(listing([]));
      await refreshing;
      expect(store().isListLoading).toBe(false);
      expect(store().filesStatusMessage).toEqual({ key: "DeviceDetail_Files_Empty" });
    });

    it("reports the entry count of a non-empty listing", async () => {
      getFiles.mockResolvedValueOnce(listing([FILE_ENTRY]));

      await store().fetchFiles(DEVICE_ID);

      expect(store().filesStatusMessage).toEqual({
        key: "DeviceDetail_Files_Loaded",
        params: { count: 1 },
      });
    });
  });

  describe("busy state", () => {
    type SaveDto = Awaited<ReturnType<typeof deviceSaveFile>>;
    type VerifyDto = Awaited<ReturnType<typeof deviceVerifyFile>>;
    const SAVED: SaveDto = {
      success: true,
      statusMessage: "Saved file: Setting/MT_ST.TXT",
      errorDetail: "",
      confirmedPath: "Setting/MT_ST.TXT",
    };
    const VERIFIED: VerifyDto = { success: true, matched: true, resultMessage: "", errorDetail: "" };
    const running = () => selectIsFileOperationRunning(store());

    it.each(["save first", "verify first"] as const)(
      "stays busy while an overlapping save and verify run (%s to finish)",
      async (order) => {
        await loadIntact(FILE_A);
        const save = deferred<SaveDto>();
        const verify = deferred<VerifyDto>();
        saveFile.mockReturnValueOnce(save.promise);
        verifyFile.mockReturnValueOnce(verify.promise);

        const saving = store().saveFile(DEVICE_ID);
        const verifying = store().verifyFile(DEVICE_ID);
        expect(store().fileOperationsInFlight).toBe(2);

        if (order === "save first") {
          save.resolve(SAVED);
          await saving;
        } else {
          verify.resolve(VERIFIED);
          await verifying;
        }
        expect(running()).toBe(true);

        if (order === "save first") {
          verify.resolve(VERIFIED);
          await verifying;
        } else {
          save.resolve(SAVED);
          await saving;
        }
        expect(running()).toBe(false);
        expect(store().fileOperationsInFlight).toBe(0);
      },
    );

    it("comes back idle after a failed save", async () => {
      await loadIntact(FILE_A);
      saveFile.mockRejectedValueOnce(new Error("timeout"));

      await store().saveFile(DEVICE_ID);

      expect(running()).toBe(false);
    });

    it("lets a device switch reset the count, and the old device's late replies leave it alone", async () => {
      await loadIntact(FILE_A);
      const save = deferred<SaveDto>();
      const verify = deferred<VerifyDto>();
      saveFile.mockReturnValueOnce(save.promise);
      verifyFile.mockReturnValueOnce(verify.promise);
      const saving = store().saveFile(DEVICE_ID);
      const verifying = store().verifyFile(DEVICE_ID);

      store().reset();
      expect(running()).toBe(false);

      // The next device starts its own save before the old answers come back.
      await loadIntact(FILE_B);
      const nextSave = deferred<SaveDto>();
      saveFile.mockReturnValueOnce(nextSave.promise);
      const nextSaving = store().saveFile(DEVICE_ID + 1);
      expect(store().fileOperationsInFlight).toBe(1);

      save.resolve(SAVED);
      verify.reject(new Error("late"));
      await saving;
      await verifying;
      expect(store().fileOperationsInFlight).toBe(1);
      expect(store().isVerificationDialogOpen).toBe(false);

      nextSave.resolve(SAVED);
      await nextSaving;
      expect(store().fileOperationsInFlight).toBe(0);
    });

    it("keeps the listing and the file read on separate flags", async () => {
      const list = deferred<FileListingDto>();
      const file = deferred<GetFileDto>();
      getFiles.mockReturnValueOnce(list.promise);
      getFile.mockReturnValueOnce(file.promise);

      const reading = store().selectFile(DEVICE_ID, FILE_A);
      const listingDone = store().fetchFiles(DEVICE_ID, true);
      expect(store().isFileLoading).toBe(true);
      expect(store().isListLoading).toBe(true);

      file.resolve(intactRead(FILE_A.path, "x"));
      await reading;
      expect(store().isFileLoading).toBe(false);
      expect(store().isListLoading).toBe(true);

      list.resolve(listing([FILE_ENTRY]));
      await listingDone;
      expect(store().isListLoading).toBe(false);
    });
  });

  describe("compare baseline and save result", () => {
    it("keeps an intact read as the baseline with its read time", async () => {
      vi.spyOn(Date, "now").mockReturnValue(42);
      await loadIntact(FILE_A, "Value=1100");
      expect(store()).toMatchObject({ fileOriginalContent: "Value=1100", fileReadAt: 42 });
      vi.restoreAllMocks();
    });

    it("has no baseline after a truncated or failed read", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));
      await store().selectFile(DEVICE_ID, FILE_A);
      expect(store()).toMatchObject({ fileOriginalContent: null, fileReadAt: null });

      await loadIntact(FILE_A);
      getFile.mockResolvedValueOnce(failedRead());
      await store().selectFile(DEVICE_ID, FILE_A);
      expect(store()).toMatchObject({ fileOriginalContent: null, fileReadAt: null });

      await loadIntact(FILE_A);
      getFile.mockRejectedValueOnce(new Error("boom"));
      await store().selectFile(DEVICE_ID, FILE_A);
      expect(store()).toMatchObject({ fileOriginalContent: null, fileReadAt: null });
    });

    it("drops the baseline on a new listing", async () => {
      await loadIntact(FILE_A);
      getFiles.mockResolvedValueOnce(listing([FILE_ENTRY]));
      await store().fetchFiles(DEVICE_ID);
      expect(store()).toMatchObject({ fileOriginalContent: null, fileReadAt: null });
    });

    it("moves the baseline to the saved text and reports ok, leaving the editor text alone", async () => {
      await loadIntact(FILE_A, "Value=1100");
      store().setFileContent("Value=1200");
      vi.spyOn(Date, "now").mockReturnValue(99);

      await expect(store().saveFile(DEVICE_ID)).resolves.toEqual({ ok: true });
      expect(store()).toMatchObject({ fileContent: "Value=1200", fileOriginalContent: "Value=1200", fileReadAt: 99 });
      vi.restoreAllMocks();
    });

    it("reports a refused or failed save with its message and keeps the baseline", async () => {
      await loadIntact(FILE_A, "Value=1100");
      store().setFileContent("Value=1200");

      saveFile.mockResolvedValueOnce({
        success: false,
        statusMessage: "",
        errorDetail: "x",
        confirmedPath: "",
        outcome: "refusedTruncated",
      });
      await expect(store().saveFile(DEVICE_ID)).resolves.toEqual({
        ok: false,
        message: { key: "DeviceDetail_Files_SaveRefusedNotIntact", params: { path: FILE_A.path } },
      });

      saveFile.mockRejectedValueOnce(new Error("No response from device."));
      await expect(store().saveFile(DEVICE_ID)).resolves.toEqual({
        ok: false,
        message: { key: "DeviceDetail_Files_SaveFailed", detail: "No response from device." },
      });
      expect(store().fileOriginalContent).toBe("Value=1100");
    });

    it("does not attempt a blocked save", async () => {
      getFile.mockResolvedValueOnce(truncatedRead(FILE_A.path));
      await store().selectFile(DEVICE_ID, FILE_A);
      await expect(store().saveFile(DEVICE_ID)).resolves.toEqual({ ok: false, message: null });
    });

    it("leaves another file's baseline alone when a save answers after the selection moved", async () => {
      await loadIntact(FILE_A, "Value=1100");
      store().setFileContent("Value=1200");
      const save = deferred<Awaited<ReturnType<typeof deviceSaveFile>>>();
      saveFile.mockReturnValueOnce(save.promise);
      const saving = store().saveFile(DEVICE_ID);

      await loadIntact(FILE_B, "Other=1");
      save.resolve({ success: true, statusMessage: "", errorDetail: "", confirmedPath: FILE_A.path });
      await expect(saving).resolves.toEqual({ ok: true });
      expect(store()).toMatchObject({ fileContent: "Other=1", fileOriginalContent: "Other=1" });
    });
  });
});
