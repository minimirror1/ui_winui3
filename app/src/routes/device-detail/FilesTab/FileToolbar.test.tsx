import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { trafficExportLog } from "@/ipc/diagnostics";
import { detailMessage } from "@/lib/detailMessage";
import { announce } from "@/shell/announcer";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { FileEditor } from "./FileEditor";
import { READ_FAILURE_WARNING } from "./fileOutcomeText";
import { COALESCE_MS } from "./useEditHistory";

vi.mock("@/ipc/device");
vi.mock("@/ipc/diagnostics");
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));
vi.mock("@/shell/announcer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shell/announcer")>()),
  announce: vi.fn(),
}));

let now = 1_000_000;
const pause = () => {
  now += COALESCE_MS + 1;
};

function node(path: string, size = 0) {
  const name = path.split(/[\\/]/).pop() ?? path;
  return { name, path, isDirectory: false, size, children: [] };
}

function open(path: string, content: string, extra: Record<string, unknown> = {}) {
  act(() => {
    useDeviceDetailStore.setState({
      selectedFile: node(path, content.length),
      fileContent: content,
      fileOriginalContent: content,
      fileSaveToken: "token",
      isFileSaveBlocked: false,
      fileSaveBlockWarning: null,
      isFileLoading: false,
      ...extra,
    });
  });
}

/** What `selectFile` leaves while the read is on its way. */
function loading(path: string) {
  act(() => {
    useDeviceDetailStore.setState({
      selectedFile: node(path),
      fileContent: "",
      fileSaveToken: null,
      isFileSaveBlocked: true,
      fileSaveBlockWarning: null,
      isFileLoading: true,
    });
  });
}

function textFile(contents: string, name: string): File {
  const file = new File([contents], name, { type: "text/plain" });
  Object.defineProperty(file, "text", { configurable: true, value: async () => contents });
  return file;
}

const content = () => useDeviceDetailStore.getState().fileContent;
const textarea = () => screen.getByLabelText<HTMLTextAreaElement>("파일 내용");
const toolbar = () => screen.getByRole("toolbar", { name: "파일 도구" });
const button = (name: string) => screen.getByRole("button", { name });
const fileInput = () => screen.getByLabelText<HTMLInputElement>("PC에서 불러오기", { selector: "input" });

const TOOL_NAMES = ["실행 취소", "다시 실행", "PC에 저장", "PC에서 불러오기", "전체 복사"];
const ALL_NAMES = [...TOOL_NAMES, "검증", "장치에 저장"];

/** Off either way: `disabled`, or `aria-disabled` (↶ ↷ keep the focus when they turn off). */
const isOff = (element: HTMLElement) =>
  (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true";

/** Which of the toolbar's and title row's buttons are on, by name. */
function enabledMap() {
  return Object.fromEntries(ALL_NAMES.map((name) => [name, !isOff(button(name))]));
}

/**
 * A real click: the button takes the focus, acts, then the browser's focus fixup runs — a focused
 * control that turned `disabled` drops the focus to `<body>` (jsdom would keep it there).
 */
function press(element: HTMLElement) {
  act(() => element.focus());
  fireEvent.click(element);
  if ((document.activeElement as HTMLButtonElement | null)?.disabled) act(() => (document.activeElement as HTMLElement).blur());
}

/** A key goes to whatever holds the focus now, as in the app. */
const keyOnFocus = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement ?? document.body, init);

describe("FileToolbar", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.mocked(save).mockReset();
    vi.mocked(writeText).mockReset();
    vi.mocked(trafficExportLog).mockReset();
    vi.mocked(announce).mockReset();
  });

  afterEach(() => {
    act(() => {
      useDeviceDetailStore.getState().reset();
      useToastStore.setState({ toasts: [] });
    });
    vi.restoreAllMocks();
  });

  it("is the same bar, in the same order, for a plain file, MT_ST.TXT and MT_SC.TXT", () => {
    render(<FileEditor deviceId={3} />);
    const shapes: string[][] = [];
    for (const path of ["Log/BOOT.TXT", "Setting/MT_ST.TXT", "Setting/MT_SC.TXT"]) {
      open(path, "10:00,22:00,1\n");
      const bar = toolbar();
      shapes.push([
        ...within(bar).getAllByRole("group").map((group) => group.getAttribute("aria-label") ?? ""),
        ...within(bar).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent ?? ""),
      ]);
    }
    expect(shapes[0]).toEqual(["편집 기록", "PC·클립보드", ...TOOL_NAMES]);
    expect(shapes[1]).toEqual(shapes[0]);
    expect(shapes[2]).toEqual(shapes[0]);
    expect(button("실행 취소")).toHaveAttribute("title", "실행 취소 (Ctrl+Z)");
    expect(button("다시 실행")).toHaveAttribute("title", "다시 실행 (Ctrl+Y)");
  });

  it("shows the folder muted beside the file name in the title row", () => {
    render(<FileEditor deviceId={3} />);
    open("Setting/MT_SC.TXT", "");
    const heading = screen.getByRole("heading", { name: "MT_SC.TXT" });
    expect(heading.parentElement).toHaveTextContent("MT_SC.TXTSetting/");
    expect(heading).toHaveClass("truncate");
  });

  describe("state policy", () => {
    it("keeps the bar visible with everything off when no file is open", () => {
      render(<FileEditor deviceId={3} />);
      expect(toolbar()).toBeInTheDocument();
      expect(Object.values(enabledMap())).toEqual(ALL_NAMES.map(() => false));
      expect(fileInput()).toBeDisabled();
    });

    it.each(["Log/BOOT.TXT", "Setting/MT_ST.TXT", "Setting/MT_SC.TXT"])(
      "turns everything off while %s is being read, and ignores a PC file picked meanwhile",
      async (path) => {
        render(<FileEditor deviceId={3} />);
        open(path, "old");
        fireEvent.change(textarea(), { target: { value: "old!" } });
        loading(path);

        expect(Object.values(enabledMap())).toEqual(ALL_NAMES.map(() => false));
        expect(fileInput()).toBeDisabled();
        fireEvent.keyDown(textarea(), { key: "z", ctrlKey: true });
        await act(async () => {
          fireEvent.change(fileInput(), { target: { files: [textFile("from pc", "x.txt")] } });
        });
        expect(content()).toBe("");
        expect(useToastStore.getState().toasts).toHaveLength(0);
      },
    );

    it("normal file: everything on, undo/redo per history", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "boot");
      expect(enabledMap()).toEqual({
        "실행 취소": false,
        "다시 실행": false,
        "PC에 저장": true,
        "PC에서 불러오기": true,
        "전체 복사": true,
        "검증": true,
        "장치에 저장": true,
      });
    });

    it("truncated read: only 장치에 저장 is off", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BIG.TXT", "partial", {
        isFileSaveBlocked: true,
        fileSaveBlockWarning: detailMessage("DeviceDetail_Files_TruncatedWarning", { deviceFileSize: 4096, receivedBytes: 2048 }),
      });
      expect(enabledMap()).toEqual({
        "실행 취소": false,
        "다시 실행": false,
        "PC에 저장": true,
        "PC에서 불러오기": true,
        "전체 복사": true,
        "검증": true,
        "장치에 저장": false,
      });
    });

    it("failed read: PC save and copy off, load and verify on, undo once something was typed", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "", { isFileSaveBlocked: true, fileSaveToken: null, fileSaveBlockWarning: READ_FAILURE_WARNING });
      expect(enabledMap()).toEqual({
        "실행 취소": false,
        "다시 실행": false,
        "PC에 저장": false,
        "PC에서 불러오기": true,
        "전체 복사": false,
        "검증": true,
        "장치에 저장": false,
      });

      fireEvent.change(textarea(), { target: { value: "typed" } });
      expect(isOff(button("실행 취소"))).toBe(false);
      expect(button("PC에 저장")).toBeDisabled();
      expect(button("전체 복사")).toBeDisabled();
    });

    it("empty file: copy off until something is typed", () => {
      render(<FileEditor deviceId={3} />);
      open("Midi/A/placeholder.txt", "");
      expect(enabledMap()).toEqual({
        "실행 취소": false,
        "다시 실행": false,
        "PC에 저장": true,
        "PC에서 불러오기": true,
        "전체 복사": false,
        "검증": true,
        "장치에 저장": true,
      });
      fireEvent.change(textarea(), { target: { value: "x" } });
      expect(button("전체 복사")).toBeEnabled();
    });
  });

  describe("plain text file", () => {
    it("undoes and redoes typing with the buttons", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "a");
      fireEvent.change(textarea(), { target: { value: "ab" } });
      pause();
      fireEvent.change(textarea(), { target: { value: "abc" } });

      fireEvent.click(button("실행 취소"));
      expect(content()).toBe("ab");
      fireEvent.click(button("실행 취소"));
      expect(content()).toBe("a");
      expect(button("실행 취소")).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button("실행 취소"));
      expect(content()).toBe("a");
      fireEvent.click(button("다시 실행"));
      fireEvent.click(button("다시 실행"));
      expect(content()).toBe("abc");
      expect(button("다시 실행")).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(button("다시 실행"));
      expect(content()).toBe("abc");
    });

    it("takes Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z in the text and after a toolbar button took the focus", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "a");
      fireEvent.change(textarea(), { target: { value: "ab" } });

      const undoKey = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        textarea().dispatchEvent(undoKey);
      });
      expect(undoKey.defaultPrevented).toBe(true);
      expect(content()).toBe("a");

      const redoKey = new KeyboardEvent("keydown", { key: "y", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        textarea().dispatchEvent(redoKey);
      });
      expect(redoKey.defaultPrevented).toBe(true);
      expect(content()).toBe("ab");

      // Focus on a toolbar button (or the title row), not the text box.
      fireEvent.keyDown(button("PC에 저장"), { key: "z", ctrlKey: true });
      expect(content()).toBe("a");
      fireEvent.keyDown(button("검증"), { key: "Z", ctrlKey: true, shiftKey: true });
      expect(content()).toBe("ab");
    });

    it("keeps the focus on ↶ / ↷ when they turn themselves off, so the keys still work", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "a");
      fireEvent.change(textarea(), { target: { value: "ab" } });

      press(button("실행 취소"));
      expect(content()).toBe("a");
      expect(button("실행 취소")).toHaveAttribute("aria-disabled", "true");
      expect(button("실행 취소")).toHaveFocus();
      expect(button("실행 취소")).toHaveClass("aria-disabled:text-muted-foreground");
      keyOnFocus({ key: "y", ctrlKey: true });
      expect(content()).toBe("ab");
      keyOnFocus({ key: "z", ctrlKey: true });
      keyOnFocus({ key: "Z", ctrlKey: true, shiftKey: true });
      expect(content()).toBe("ab");

      press(button("실행 취소"));
      expect(content()).toBe("a");
      press(button("다시 실행"));
      expect(content()).toBe("ab");
      expect(button("다시 실행")).toHaveAttribute("aria-disabled", "true");
      expect(button("다시 실행")).toHaveFocus();
      keyOnFocus({ key: "z", ctrlKey: true });
      expect(content()).toBe("a");
    });

    it("leaves keys alone while an IME is composing", () => {
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "a");
      fireEvent.change(textarea(), { target: { value: "ab" } });
      const composing = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true, isComposing: true });
      act(() => {
        textarea().dispatchEvent(composing);
      });
      expect(composing.defaultPrevented).toBe(false);
      expect(content()).toBe("ab");
    });

    it("saves to the PC with CRLF under the open file's name and extension", async () => {
      vi.mocked(save).mockResolvedValueOnce("C:\\work\\BOOT.TXT");
      vi.mocked(trafficExportLog).mockResolvedValueOnce(undefined);
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "one\ntwo\n");

      await act(async () => {
        fireEvent.click(button("PC에 저장"));
      });
      expect(save).toHaveBeenCalledWith({ defaultPath: "BOOT.TXT", filters: [{ name: "TXT", extensions: ["TXT", "txt"] }] });
      expect(trafficExportLog).toHaveBeenCalledWith("C:\\work\\BOOT.TXT", "one\r\ntwo\r\n");
      expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ message: "C:\\work\\BOOT.TXT에 저장했습니다.", variant: "success" });

      vi.mocked(save).mockResolvedValueOnce(null);
      open("Media/MT_01.CSV", "1,2");
      await act(async () => {
        fireEvent.click(button("PC에 저장"));
      });
      expect(save).toHaveBeenLastCalledWith({ defaultPath: "MT_01.CSV", filters: [{ name: "CSV", extensions: ["CSV", "csv"] }] });
      expect(fileInput()).toHaveAttribute("accept", ".txt,.csv,.ini,text/*");
    });

    it("loads a CRLF PC file as LF in one undoable step", async () => {
      render(<FileEditor deviceId={3} />);
      open("Error/E.ini", "old");
      expect(fileInput().accept).toBe(".txt,.csv,.ini,text/*");

      await act(async () => {
        fireEvent.change(fileInput(), { target: { files: [textFile("x=1\r\ny=2\r\n", "E.ini")] } });
      });
      expect(content()).toBe("x=1\ny=2\n");
      expect(useToastStore.getState().toasts.at(-1)?.variant).toBe("success");
      fireEvent.click(button("실행 취소"));
      expect(content()).toBe("old");
    });

    it("keeps the device copy as the compare baseline after a PC load, so the dialog shows the whole difference", async () => {
      render(<FileEditor deviceId={3} />);
      open("Error/E.ini", "old");

      await act(async () => {
        fireEvent.change(fileInput(), { target: { files: [textFile("x=1\r\n", "E.ini")] } });
      });
      expect(useDeviceDetailStore.getState().fileOriginalContent).toBe("old");

      fireEvent.click(button("장치에 저장"));
      const dialog = screen.getByRole("dialog", { name: "E.ini 변경 내용 확인" });
      expect(dialog.querySelector('tr[data-kind="modified"], tr[data-kind="removed"]')).toHaveTextContent("old");
      expect(dialog).toHaveTextContent("x=1");
    });

    it("drops a PC file whose read finished after another file was opened", async () => {
      render(<FileEditor deviceId={3} />);
      open("Log/A.TXT", "a");
      let finish: (text: string) => void = () => {};
      const file = new File([""], "late.txt");
      Object.defineProperty(file, "text", { value: () => new Promise<string>((resolve) => (finish = resolve)) });

      fireEvent.change(fileInput(), { target: { files: [file] } });
      open("Log/B.TXT", "b");
      await act(async () => finish("late"));
      expect(content()).toBe("b");
    });

    it("copies everything: a check on the button and one announcement, no toast; a failure toasts", async () => {
      vi.mocked(writeText).mockResolvedValueOnce(undefined);
      render(<FileEditor deviceId={3} />);
      open("Log/BOOT.TXT", "one\r\ntwo");
      expect(button("전체 복사").querySelector("[data-succeeded-check]")).toBeNull();

      await act(async () => {
        fireEvent.click(button("전체 복사"));
      });
      expect(writeText).toHaveBeenCalledWith("one\ntwo");
      expect(button("전체 복사").querySelector("[data-succeeded-check]")).not.toBeNull();
      expect(button("전체 복사")).toHaveAccessibleName("전체 복사");
      expect(announce).toHaveBeenCalledWith("전체 내용을 복사했습니다.");
      expect(useToastStore.getState().toasts).toHaveLength(0);

      vi.mocked(writeText).mockRejectedValueOnce(new Error("denied"));
      await act(async () => {
        fireEvent.click(button("전체 복사"));
      });
      expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ message: "복사하지 못했습니다.", variant: "error" });
    });
  });

  describe("caret after undo / redo / load", () => {
    it.each([
      ["Setting/MT_ST.TXT", "mt-st-caret-line"],
      ["Setting/MT_SC.TXT", "mt-sc-caret-line"],
    ])("%s puts the caret where the text changed", async (path, caretLine) => {
      const start = "10:00,22:00,1\n10:00,22:00,1\n10:00,22:00,1";
      const typed = "10:00,22:00,1\n10:00,22:00,1\n11:00,22:00,1";
      const changeAt = start.lastIndexOf("10:00");
      render(<FileEditor deviceId={3} />);
      open(path, start);
      textarea().setSelectionRange(0, 0);
      fireEvent.select(textarea());

      fireEvent.change(textarea(), { target: { value: typed } });
      textarea().setSelectionRange(0, 0);
      fireEvent.select(textarea());

      fireEvent.click(button("실행 취소"));
      expect(content()).toBe(start);
      expect(textarea().selectionStart).toBe(changeAt + 1);
      expect(screen.getByTestId(caretLine)).toHaveAttribute("data-line", "2");

      textarea().setSelectionRange(0, 0);
      fireEvent.select(textarea());
      fireEvent.keyDown(button("다시 실행"), { key: "y", ctrlKey: true });
      expect(content()).toBe(typed);
      expect(textarea().selectionStart).toBe(changeAt + 1);
      expect(screen.getByTestId(caretLine)).toHaveAttribute("data-line", "2");

      await act(async () => {
        fireEvent.change(fileInput(), { target: { files: [textFile("10:00,22:00,1\r\n09:00,22:00,1\r\n", "MT.TXT")] } });
      });
      expect(content()).toBe("10:00,22:00,1\n09:00,22:00,1\n");
      expect(textarea().selectionStart).toBe("10:00,22:00,1\n".length);
      expect(screen.getByTestId(caretLine)).toHaveAttribute("data-line", "1");
    });
  });
});
