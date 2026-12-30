import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n";
import { deviceGetFile, deviceGetFiles, deviceSaveFile, deviceVerifyFile } from "@/ipc/device";
import type { FileEntryDto } from "@/ipc/FileEntryDto";
import type { GetFileDto } from "@/ipc/GetFileDto";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useSerialProgressStore } from "@/stores/serialProgressStore";
import { FileManagementTab } from "../FileManagementTab";

vi.mock("@/ipc/device");

const getFiles = vi.mocked(deviceGetFiles);
const getFile = vi.mocked(deviceGetFile);
const saveFile = vi.mocked(deviceSaveFile);
const verifyFile = vi.mocked(deviceVerifyFile);

const ENTRIES: FileEntryDto[] = [
  { name: "Setting", path: "Setting", isDirectory: true, parentIndex: -1, size: 0 },
  { name: "MT_ST.TXT", path: "Setting/MT_ST.TXT", isDirectory: false, parentIndex: 0, size: 11 },
];

function read(overrides: Partial<GetFileDto> = {}): GetFileDto {
  return {
    success: true,
    path: "Setting/MT_ST.TXT",
    content: "Value=1100",
    receivedBytes: 10,
    deviceFileSize: 11,
    isTruncated: false,
    isSaveBlocked: false,
    saveBlockWarning: "",
    statusMessage: "Loaded file: Setting/MT_ST.TXT",
    errorDetail: "",
    saveToken: "token",
    ...overrides,
  };
}

/** Opens `Setting/` and clicks `MT_ST.TXT`, which is what triggers the GET_FILE. */
async function openTheFile() {
  fireEvent.click(screen.getByRole("treeitem", { name: /Setting/ }));
  await act(async () => {
    fireEvent.click(screen.getByRole("treeitem", { name: /MT_ST\.TXT/ }));
  });
}

/** 장치에 저장 only opens the compare dialog… */
function openCompare() {
  fireEvent.click(screen.getByRole("button", { name: "장치에 저장" }));
}
/** …and its 보내기 is what sends. */
function clickSend() {
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /보내기/ }));
}

describe("FilesTab", () => {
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
    useConnectionStore.setState({
      status: { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false },
    });
    useDeviceDetailStore.setState({
      files: ENTRIES,
      filesStatusMessage: { key: "DeviceDetail_Files_Loaded", params: { count: 2 } },
    });
  });

  afterEach(() => {
    // `act` 로 감싸는 이유: 이 훅은 RTL 의 자동 cleanup 보다 먼저 돌아서, 아직 마운트된
    // 트리를 다시 그리게 만든다.
    act(() => {
      useDeviceDetailStore.getState().reset();
      useConnectionStore.setState(connectionInitialState);
    });
  });

  it("shows the restored tree and the listing's status line, directories collapsed", () => {
    render(<FileManagementTab deviceId={3} />);

    expect(screen.getByText("파일 2개를 불러왔습니다.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Setting/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("treeitem", { name: /MT_ST\.TXT/ })).not.toBeInTheDocument();
  });

  it("starts with no file selected and the editor disabled", () => {
    render(<FileManagementTab deviceId={3} />);

    expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
    expect(screen.getByLabelText("파일 내용")).toBeDisabled();
    expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();
  });

  it("loads the clicked file's content into the editor", async () => {
    getFile.mockResolvedValue(read());
    render(<FileManagementTab deviceId={3} />);

    await openTheFile();

    expect(getFile).toHaveBeenCalledWith(3, "Setting/MT_ST.TXT", 11);
    expect(screen.getByLabelText("파일 내용")).toHaveValue("Value=1100");
    expect(screen.getByRole("button", { name: "장치에 저장" })).toBeEnabled();
    // The open file's row uses the same selected tint as the motion-file list and the nav rail.
    const row = screen.getByRole("treeitem", { name: /MT_ST\.TXT/ });
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveClass("bg-primary-subtle", "text-primary");
  });

  it("does not read a directory — clicking one only expands it", async () => {
    render(<FileManagementTab deviceId={3} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("treeitem", { name: /Setting/ }));
    });

    expect(getFile).not.toHaveBeenCalled();
    expect(screen.getByRole("treeitem", { name: /Setting/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("warns and disables Save when the device cut the content short", async () => {
    getFile.mockResolvedValue(
      read({
        content: "Val",
        receivedBytes: 3,
        deviceFileSize: 11,
        isTruncated: true,
        isSaveBlocked: true,
        saveBlockWarning: "장치가 파일을 잘라서 보냈습니다. 11바이트 중 3바이트만 수신했습니다.",
        saveToken: null,
      }),
    );
    render(<FileManagementTab deviceId={3} />);

    await openTheFile();

    expect(screen.getByRole("alert")).toHaveTextContent("저장 차단됨");
    expect(screen.getByRole("alert")).toHaveTextContent("11바이트 중 3바이트만 받았습니다");
    expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();
    // 내용은 보여준다 — 막는 것은 쓰기뿐이다.
    expect(screen.getByLabelText("파일 내용")).toHaveValue("Val");
  });

  it("paints the save-block warning with the shared caution tokens, not hardcoded amber", async () => {
    getFile.mockResolvedValue(
      read({
        content: "Val",
        receivedBytes: 3,
        deviceFileSize: 11,
        isTruncated: true,
        isSaveBlocked: true,
        saveBlockWarning: "장치가 파일을 잘라서 보냈습니다. 11바이트 중 3바이트만 수신했습니다.",
        saveToken: null,
      }),
    );
    render(<FileManagementTab deviceId={3} />);

    await openTheFile();

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("conn-caution");
    expect(alert.className).not.toContain("amber-");
    const icon = alert.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("conn-caution");
    expect(icon?.getAttribute("class")).not.toContain("amber-");
  });

  it("renders the truncated-file warning in English with both byte counts in the en UI", async () => {
    await i18n.changeLanguage("en");
    try {
      getFile.mockResolvedValue(
        read({
          outcome: "truncated",
          content: "Val",
          receivedBytes: 3,
          deviceFileSize: 11,
          isTruncated: true,
          isSaveBlocked: true,
          saveBlockWarning: "장치가 파일을 잘라서 보냈습니다. 11바이트 중 3바이트만 수신했습니다.",
          saveToken: null,
        }),
      );
      render(<FileManagementTab deviceId={3} />);

      await openTheFile();

      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Save blocked");
      expect(alert).toHaveTextContent("only 3 of 11 bytes arrived");
      expect(alert.textContent).not.toMatch(/[가-힣]/);
      expect(screen.getByText("Only part of Setting/MT_ST.TXT arrived. Saving is blocked.")).toBeInTheDocument();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("shows a refused save (no intact read) as its own localized line, not the backend's sentence", async () => {
    getFile.mockResolvedValue(read());
    saveFile.mockResolvedValue({
      success: false,
      statusMessage: "Failed to save file: 이 파일을 온전히 읽은 기록이 없어 저장을 거부했습니다.",
      errorDetail: "이 파일을 온전히 읽은 기록이 없어 저장을 거부했습니다. 파일을 다시 불러온 뒤 저장하십시오.",
      confirmedPath: "",
      outcome: "refusedTruncated",
    });
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();

    openCompare();
    await act(async () => clickSend());

    // The dialog stays open with the refusal inline; the status line behind it says the same.
    const refusal =
      "Setting/MT_ST.TXT 파일을 온전히 읽은 기록이 없어 저장하지 않았습니다. 파일을 다시 불러온 뒤 저장해 주십시오.";
    expect(within(screen.getByRole("dialog")).getByRole("alert")).toHaveTextContent(refusal);
    expect(screen.getAllByText(refusal)).toHaveLength(2);
    expect(screen.queryByText(/저장을 거부했습니다/)).not.toBeInTheDocument();
  });

  it("warns and disables Save when the content could not be read at all", async () => {
    getFile.mockResolvedValue(
      read({
        success: false,
        path: "",
        content: "",
        receivedBytes: 0,
        isSaveBlocked: true,
        saveBlockWarning: "파일 내용을 읽지 못해 온전한지 확인할 수 없습니다. 저장이 차단됩니다.",
        statusMessage: "Failed to load file content: No response from device.",
        errorDetail: "No response from device.",
        saveToken: null,
      }),
    );
    render(<FileManagementTab deviceId={3} />);

    await openTheFile();

    expect(screen.getByRole("alert")).toHaveTextContent("온전한지 확인할 수 없습니다. 저장을 막았습니다.");
    expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "검증" })).toBeEnabled();
  });

  it("saves the edited content and shows the device's confirmation", async () => {
    getFile.mockResolvedValue(read());
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();

    fireEvent.change(screen.getByLabelText("파일 내용"), { target: { value: "Value=1200" } });
    openCompare();
    await act(async () => clickSend());

    expect(saveFile).toHaveBeenCalledWith(3, "Setting/MT_ST.TXT", "Value=1200", "token");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Setting/MT_ST.TXT 파일을 저장했습니다.")).toBeInTheDocument();
  });

  it("compares against what the device holds, then makes the sent text the new baseline and flashes ✓", async () => {
    getFile.mockResolvedValue(read());
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();
    const saveButton = screen.getByRole("button", { name: "장치에 저장" });

    fireEvent.change(screen.getByLabelText("파일 내용"), { target: { value: "Value=1200" } });
    saveButton.focus(); // what a real click does
    openCompare();
    const dialog = screen.getByRole("dialog", { name: "MT_ST.TXT 변경 내용 확인" });
    expect(saveFile).not.toHaveBeenCalled();
    const modified = dialog.querySelector<HTMLElement>('tr[data-kind="modified"]')!;
    expect(modified.querySelector("del")).toHaveTextContent("1100");
    expect(modified.querySelector("ins")).toHaveTextContent("1200");

    await act(async () => clickSend());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useDeviceDetailStore.getState().fileOriginalContent).toBe("Value=1200");
    expect(saveButton.querySelector("[data-succeeded-check]")).not.toBeNull();
    expect(saveButton).toHaveFocus();

    // The next compare starts from what was sent.
    openCompare();
    expect(screen.getByRole("dialog")).toHaveTextContent("변경된 내용이 없습니다.");
  });

  it("keeps the dialog open with the failure inline when the save throws", async () => {
    getFile.mockResolvedValue(read());
    saveFile.mockRejectedValue(new Error("No response from device."));
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();
    fireEvent.change(screen.getByLabelText("파일 내용"), { target: { value: "Value=1200" } });

    openCompare();
    await act(async () => clickSend());

    const dialog = screen.getByRole("dialog");
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent("파일을 저장하지 못했습니다.");
    fireEvent.click(within(alert).getByRole("button", { name: "자세히" }));
    expect(alert).toHaveTextContent("No response from device.");
    expect(useDeviceDetailStore.getState().fileOriginalContent).toBe("Value=1100");
    expect(within(dialog).getByRole("button", { name: "보내기" })).toBeEnabled();
  });

  it("shows how far the save to this tab's device has got, inside the compare dialog", async () => {
    getFile.mockResolvedValue(read());
    saveFile.mockReturnValue(new Promise(() => {}));
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();
    openCompare();
    act(() => clickSend());

    const progress = (id: number, deviceId: number) =>
      act(() => {
        useSerialProgressStore
          .getState()
          .applyExchange({ id, deviceId, command: "SAVE_FILE", direction: "tx", done: 10, total: 40, outcome: null });
        // As after the 400 ms the store waits.
        useSerialProgressStore.setState((state) => ({ exchange: state.exchange && { ...state.exchange, visible: true } }));
      });
    const dialog = within(screen.getByRole("dialog"));
    progress(1, 4);
    expect(dialog.queryByRole("progressbar")).not.toBeInTheDocument();
    progress(2, 3);
    expect(dialog.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");

    act(() => useSerialProgressStore.getState().reset());
  });

  it("opens the verification dialog with the device's verdict and closes it again", async () => {
    getFile.mockResolvedValue(read());
    verifyFile.mockResolvedValue({
      success: true,
      matched: true,
      resultMessage: "Content Matches Device",
      errorDetail: "",
    });
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "검증" }));
    });

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("검증 결과");
    expect(dialog).toHaveTextContent("장치에 있는 파일과 내용이 같습니다.");

    fireEvent.click(screen.getByRole("button", { name: "확인" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("refreshes the listing and clears the open file", async () => {
    getFile.mockResolvedValue(read());
    getFiles.mockResolvedValue({
      success: true,
      entries: ENTRIES,
      statusMessage: "Loaded 2 file entries.",
      errorDetail: "",
      motionDataCount: 0,
    });
    render(<FileManagementTab deviceId={3} />);
    await openTheFile();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
    });

    expect(getFiles).toHaveBeenCalledWith(3);
    expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();
  });

  describe("Refresh gating", () => {
    const LISTING = {
      success: true,
      entries: ENTRIES,
      statusMessage: "Loaded 2 file entries.",
      errorDetail: "",
      motionDataCount: 0,
    };
    const BUSY = "파일을 불러오거나 저장·검증하는 중입니다. 끝나면 새로고침할 수 있습니다.";
    const refresh = () => screen.getByRole("button", { name: "새로고침" });

    /** A promise the test settles by hand, to hold an IPC call in flight. */
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it("is enabled when connected and idle, and refreshes the current device", async () => {
      getFiles.mockResolvedValue(LISTING);
      render(<FileManagementTab deviceId={7} />);

      expect(refresh()).toBeEnabled();
      expect(refresh()).not.toHaveAttribute("title");
      expect(refresh()).not.toHaveAttribute("aria-describedby");

      await act(async () => {
        fireEvent.click(refresh());
      });
      expect(getFiles).toHaveBeenCalledTimes(1);
      expect(getFiles).toHaveBeenCalledWith(7);
    });

    it("is off while the listing loads and comes back when it arrives", async () => {
      const listing = deferred<typeof LISTING>();
      getFiles.mockReturnValue(listing.promise);
      render(<FileManagementTab deviceId={3} />);

      act(() => {
        fireEvent.click(refresh());
      });
      expect(refresh()).toBeDisabled();
      expect(refresh()).toHaveAttribute("title", BUSY);
      expect(refresh()).toHaveAccessibleDescription(BUSY);
      fireEvent.click(refresh());
      expect(getFiles).toHaveBeenCalledTimes(1);

      await act(async () => listing.resolve(LISTING));
      expect(refresh()).toBeEnabled();
    });

    it("is off while a file is loading", async () => {
      const file = deferred<GetFileDto>();
      getFile.mockReturnValue(file.promise);
      render(<FileManagementTab deviceId={3} />);

      fireEvent.click(screen.getByRole("treeitem", { name: /Setting/ }));
      act(() => {
        fireEvent.click(screen.getByRole("treeitem", { name: /MT_ST\.TXT/ }));
      });
      expect(refresh()).toBeDisabled();

      await act(async () => file.resolve(read()));
      expect(refresh()).toBeEnabled();
    });

    it("is off while a save is in flight", async () => {
      getFile.mockResolvedValue(read());
      const save = deferred<Awaited<ReturnType<typeof deviceSaveFile>>>();
      saveFile.mockReturnValue(save.promise);
      render(<FileManagementTab deviceId={3} />);
      await openTheFile();
      // Held as a node: the compare dialog hides the page from role queries.
      const button = refresh();

      openCompare();
      act(() => clickSend());
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(BUSY);

      await act(async () =>
        save.resolve({
          success: true,
          statusMessage: "Saved file: Setting/MT_ST.TXT",
          errorDetail: "",
          confirmedPath: "Setting/MT_ST.TXT",
        }),
      );
      expect(button).toBeEnabled();
    });

    it("is off while a verify is in flight, even if it fails", async () => {
      getFile.mockResolvedValue(read());
      const verify = deferred<Awaited<ReturnType<typeof deviceVerifyFile>>>();
      verifyFile.mockReturnValue(verify.promise);
      render(<FileManagementTab deviceId={3} />);
      await openTheFile();

      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "검증" }));
      });
      expect(refresh()).toBeDisabled();

      await act(async () =>
        verify.resolve({ success: false, matched: false, resultMessage: "", errorDetail: "x" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "확인" }));
      expect(refresh()).toBeEnabled();
    });

    it.each(["save", "verify"] as const)(
      "stays off while an overlapping save and verify run, until both finish (%s first)",
      async (first) => {
        getFile.mockResolvedValue(read());
        const save = deferred<Awaited<ReturnType<typeof deviceSaveFile>>>();
        const verify = deferred<Awaited<ReturnType<typeof deviceVerifyFile>>>();
        saveFile.mockReturnValue(save.promise);
        verifyFile.mockReturnValue(verify.promise);
        render(<FileManagementTab deviceId={3} />);
        await openTheFile();
        // Held as a node: the verification dialog that opens later hides the page from role queries.
        const button = refresh();

        const verifyButton = screen.getByRole("button", { name: "검증" });

        openCompare();
        act(() => {
          clickSend();
          fireEvent.click(verifyButton);
        });
        expect(button).toBeDisabled();

        const finishSave = () =>
          save.resolve({
            success: true,
            statusMessage: "Saved file: Setting/MT_ST.TXT",
            errorDetail: "",
            confirmedPath: "Setting/MT_ST.TXT",
          });
        const finishVerify = () =>
          verify.resolve({ success: true, matched: true, resultMessage: "", errorDetail: "" });

        await act(async () => (first === "save" ? finishSave() : finishVerify()));
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription(BUSY);

        await act(async () => (first === "save" ? finishVerify() : finishSave()));
        expect(button).toBeEnabled();
      },
    );

    it("comes back on when the device switches mid-save, and the late answer leaves it on", async () => {
      getFile.mockResolvedValue(read());
      const save = deferred<Awaited<ReturnType<typeof deviceSaveFile>>>();
      saveFile.mockReturnValue(save.promise);
      render(<FileManagementTab deviceId={3} />);
      await openTheFile();

      const button = refresh();

      openCompare();
      act(() => clickSend());
      expect(button).toBeDisabled();

      // The reset clears the file, which also takes the compare dialog down.
      act(() => useDeviceDetailStore.getState().reset());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(refresh()).toBeEnabled();

      await act(async () =>
        save.resolve({
          success: true,
          statusMessage: "Saved file: Setting/MT_ST.TXT",
          errorDetail: "",
          confirmedPath: "Setting/MT_ST.TXT",
        }),
      );
      expect(refresh()).toBeEnabled();
      expect(useDeviceDetailStore.getState().fileOperationsInFlight).toBe(0);
    });

    it("is off with a not-connected reason when the link is down, and back on when it returns", () => {
      useConnectionStore.setState(connectionInitialState);
      render(<FileManagementTab deviceId={3} />);

      const reason = "장치와 연결돼 있지 않습니다. 연결 화면에서 포트를 골라 먼저 연결해 주십시오.";
      expect(refresh()).toBeDisabled();
      expect(refresh()).toHaveAttribute("title", reason);
      expect(refresh()).toHaveAccessibleDescription(reason);

      act(() =>
        useConnectionStore.setState({
          status: { connected: true, port: null, baudRate: null, virtualMode: true },
        }),
      );
      expect(refresh()).toBeEnabled();
      expect(refresh()).not.toHaveAttribute("aria-describedby");
    });
  });

  describe("tree selection during a listing refresh", () => {
    const LISTING = {
      success: true,
      entries: ENTRIES,
      statusMessage: "Loaded 2 file entries.",
      errorDetail: "",
      motionDataCount: 0,
    };
    const fileRow = () => screen.getByRole("treeitem", { name: /MT_ST\.TXT/ });

    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it("refuses a file pick while the listing is in flight and takes it once the listing lands", async () => {
      const listing = deferred<typeof LISTING>();
      getFiles.mockReturnValue(listing.promise);
      getFile.mockResolvedValue(read());
      render(<FileManagementTab deviceId={3} />);
      fireEvent.click(screen.getByRole("treeitem", { name: /Setting/ }));

      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
      });
      expect(screen.getByRole("status", { name: "파일 목록 불러오는 중" })).toBeInTheDocument();
      expect(fileRow()).toHaveAttribute("aria-disabled", "true");
      // Still a focusable button: keyboard users keep their place in the tree.
      expect(fileRow()).toBeEnabled();
      // Directories still fold — only picking a file waits.
      expect(screen.getByRole("treeitem", { name: /Setting/ })).not.toHaveAttribute("aria-disabled");

      await act(async () => {
        fireEvent.click(fileRow());
      });
      expect(getFile).not.toHaveBeenCalled();
      expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();

      await act(async () => listing.resolve(LISTING));
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(fileRow()).not.toHaveAttribute("aria-disabled");

      await act(async () => {
        fireEvent.click(fileRow());
      });
      expect(getFile).toHaveBeenCalledWith(3, "Setting/MT_ST.TXT", 11);
      expect(screen.getByLabelText("파일 내용")).toHaveValue("Value=1100");
    });

    it("shows the file-read spinner (not the listing one) while a file loads with no refresh running", async () => {
      const file = deferred<GetFileDto>();
      getFile.mockReturnValue(file.promise);
      render(<FileManagementTab deviceId={3} />);
      fireEvent.click(screen.getByRole("treeitem", { name: /Setting/ }));

      act(() => {
        fireEvent.click(fileRow());
      });
      expect(getFile).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status", { name: "파일 불러오는 중" })).toBeInTheDocument();
      expect(fileRow()).not.toHaveAttribute("aria-disabled");

      await act(async () => file.resolve(read()));
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByLabelText("파일 내용")).toHaveValue("Value=1100");
    });
  });

  describe("heading row and favorites", () => {
    const SC_ENTRIES: FileEntryDto[] = [
      ...ENTRIES,
      { name: "MT_SC.TXT", path: "Setting/MT_SC.TXT", isDirectory: false, parentIndex: 0, size: 7 },
    ];
    const motor = () => screen.getByRole("button", { name: "모터설정 MT_ST" });
    const schedule = () => screen.getByRole("button", { name: "스케쥴 MT_SC" });

    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it("puts 새로고침 in the heading row right after 「장치 파일」, not in the file panel", () => {
      render(<FileManagementTab deviceId={3} />);

      const heading = screen.getByRole("heading", { level: 2, name: "장치 파일" });
      const refresh = screen.getByRole("button", { name: "새로고침" });
      expect(heading.nextElementSibling).toBe(refresh);
      expect(heading.parentElement).toHaveClass("flex", "items-center");
      expect(screen.getByRole("tree").parentElement).not.toContainElement(refresh);
    });

    it("shows the two favorites with two-line labels at the top of the file panel", () => {
      useDeviceDetailStore.setState({ files: SC_ENTRIES });
      render(<FileManagementTab deviceId={3} />);

      const panel = screen.getByRole("tree").parentElement!;
      expect(panel).toContainElement(motor());
      expect(panel).toContainElement(schedule());
      expect([...motor().children].map((line) => line.textContent)).toEqual(["모터설정", "MT_ST"]);
      expect([...schedule().children].map((line) => line.textContent)).toEqual(["스케쥴", "MT_SC"]);
      expect(motor()).toBeEnabled();
      expect(schedule()).toBeEnabled();
    });

    it.each([
      ["모터설정 MT_ST", "Setting/MT_ST.TXT", 11, "Value=1100"],
      ["스케쥴 MT_SC", "Setting/MT_SC.TXT", 7, "Mon=0900"],
    ])("%s opens %s in the editor while Setting/ stays collapsed", async (name, path, size, content) => {
      useDeviceDetailStore.setState({ files: SC_ENTRIES });
      getFile.mockResolvedValue(read({ path, content, deviceFileSize: size }));
      render(<FileManagementTab deviceId={3} />);
      expect(screen.getByRole("treeitem", { name: /Setting/ })).toHaveAttribute("aria-expanded", "false");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name }));
      });

      expect(getFile).toHaveBeenCalledTimes(1);
      expect(getFile).toHaveBeenCalledWith(3, path, size);
      expect(screen.getByRole("heading", { level: 3, name: path.split("/")[1] })).toBeInTheDocument();
      expect(screen.getByLabelText("파일 내용")).toHaveValue(content);
      expect(screen.getByRole("button", { name: "장치에 저장" })).toBeEnabled();
    });

    it("opens the device's own path when it reports another case", async () => {
      useDeviceDetailStore.setState({
        files: [
          { name: "SETTING", path: "SETTING", isDirectory: true, parentIndex: -1, size: 0 },
          { name: "mt_st.txt", path: "SETTING/mt_st.txt", isDirectory: false, parentIndex: 0, size: 11 },
        ],
      });
      getFile.mockResolvedValue(read({ path: "SETTING/mt_st.txt" }));
      render(<FileManagementTab deviceId={3} />);

      await act(async () => {
        fireEvent.click(motor());
      });

      expect(getFile).toHaveBeenCalledWith(3, "SETTING/mt_st.txt", 11);
    });

    it("disables a favorite whose file is not on the device, with the reason as its tooltip", () => {
      render(<FileManagementTab deviceId={3} />);

      expect(motor()).toBeEnabled();
      expect(schedule()).toBeDisabled();
      expect(schedule()).toHaveAttribute("title", "장치에 Setting/MT_SC.TXT 파일이 없습니다.");
      fireEvent.click(schedule());
      expect(getFile).not.toHaveBeenCalled();
      expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
    });

    it("renders with an empty listing without crashing", () => {
      useDeviceDetailStore.setState({ files: [] });
      render(<FileManagementTab deviceId={3} />);

      expect(motor()).toBeDisabled();
      expect(schedule()).toBeDisabled();
    });

    it("refuses a favorite while the listing is in flight and takes it once the listing lands", async () => {
      const listing = deferred<Awaited<ReturnType<typeof deviceGetFiles>>>();
      getFiles.mockReturnValue(listing.promise);
      getFile.mockResolvedValue(read());
      render(<FileManagementTab deviceId={3} />);

      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
      });
      expect(motor()).toBeDisabled();
      await act(async () => {
        fireEvent.click(motor());
      });
      expect(getFile).not.toHaveBeenCalled();

      await act(async () =>
        listing.resolve({
          success: true,
          entries: ENTRIES,
          statusMessage: "Loaded 2 file entries.",
          errorDetail: "",
          motionDataCount: 0,
        }),
      );
      expect(motor()).toBeEnabled();
      await act(async () => {
        fireEvent.click(motor());
      });
      expect(getFile).toHaveBeenCalledWith(3, "Setting/MT_ST.TXT", 11);
    });
  });
});
