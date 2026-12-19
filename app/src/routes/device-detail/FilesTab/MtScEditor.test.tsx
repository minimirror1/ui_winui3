import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { trafficExportLog } from "@/ipc/diagnostics";
import type { SaveFileResult } from "@/stores/deviceDetail/types";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { FileEditor } from "./FileEditor";
import { COALESCE_MS } from "./useEditHistory";

vi.mock("@/ipc/device");
vi.mock("@/ipc/diagnostics");
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));

const OPEN = "10:00,22:00,1";
const SAMPLE = [OPEN, OPEN, OPEN, OPEN, OPEN, "10:00,24:00,1", "10:00,22:00,0"].join("\n");
const CLEAN = [OPEN, OPEN, OPEN, OPEN, OPEN, OPEN, "00:00,00:00,0"].join("\n");
const PATH = "Setting/MT_SC.TXT";

let now = 1_000_000;
const originalSaveFile = useDeviceDetailStore.getState().saveFile;
const saveFile = vi.fn(async (): Promise<SaveFileResult> => ({ ok: true }));

/** `original` is what the device holds — the compare dialog's left side; by default the same text. */
function open(content: string, path = PATH, original = content) {
  const name = path.split(/[\\/]/).pop() ?? path;
  act(() => {
    useDeviceDetailStore.setState({
      selectedFile: { name, path, isDirectory: false, size: content.length, children: [] },
      fileContent: content,
      fileOriginalContent: original,
      fileReadAt: now,
      fileSaveToken: "token",
      isFileSaveBlocked: false,
    });
  });
}

const content = () => useDeviceDetailStore.getState().fileContent;
const textarea = () => screen.getByLabelText<HTMLTextAreaElement>("파일 내용");
const openInput = () => screen.getByLabelText<HTMLInputElement>("오픈");
const closeInput = () => screen.getByLabelText<HTMLInputElement>("마감");
const closedSwitch = () => screen.getByRole("switch", { name: "휴무" });
const readings = () => within(screen.getByRole("list", { name: "줄별 해석" })).getAllByRole("listitem");
const undoButton = () => screen.getByRole("button", { name: "실행 취소" });
const redoButton = () => screen.getByRole("button", { name: "다시 실행" });
const saveButton = () => screen.getByRole("button", { name: "장치에 저장" });

function caretAt(offset: number) {
  const box = textarea();
  box.setSelectionRange(offset, offset);
  fireEvent.select(box);
}
/** The caret at the start of 0-based line `index` of the textarea's (LF) value. */
function caretOnLine(index: number) {
  const lines = textarea().value.split("\n");
  caretAt(lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0));
}

function textFile(contents: string, name: string): File {
  const file = new File([contents], name, { type: "text/plain" });
  Object.defineProperty(file, "text", { configurable: true, value: async () => contents });
  return file;
}

describe("MtScEditor", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.mocked(save).mockReset();
    vi.mocked(writeText).mockReset();
    vi.mocked(trafficExportLog).mockReset();
    saveFile.mockClear();
    useDeviceDetailStore.setState({ saveFile });
  });

  afterEach(() => {
    act(() => {
      useDeviceDetailStore.getState().reset();
      useDeviceDetailStore.setState({ saveFile: originalSaveFile });
      useToastStore.setState({ toasts: [] });
    });
    vi.restoreAllMocks();
  });

  it("opens for Setting/MT_SC.TXT case- and separator-insensitively, with the shared file toolbar", () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE, "setting\\mt_sc.txt");
    for (const name of ["PC에 저장", "PC에서 불러오기", "전체 복사", "실행 취소", "다시 실행", "검증", "장치에 저장"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(textarea()).toHaveAttribute("wrap", "off");
    expect(screen.getByRole("group", { name: "1번째 줄 값 (월)" })).toBeInTheDocument();
    expect(screen.getByText("이 파일은 장치에 저장된 운영시간입니다. 매장 운영시간을 바꾸려면 설정 › 운영시간에서 장치에 보내십시오.")).toBeInTheDocument();
  });

  it("shows the day of each line and its reading row by row", () => {
    render(<FileEditor deviceId={3} />);
    open(`${SAMPLE}\nextra\n`);

    expect(screen.getAllByTestId("mt-sc-gutter-row").map((row) => row.textContent)).toEqual([
      "월", "화", "수", "목", "금", "토", "일", "8", "9",
    ]);
    const rows = readings();
    expect(rows.map((row) => row.dataset.kind)).toEqual(["open", "open", "open", "open", "open", "error", "closed", "unused", "none"]);
    expect(rows[0]).toHaveTextContent("10:00 ~ 22:00영업");
    expect(rows[5]).toHaveTextContent("마감 24:00은 쓸 수 없습니다. 23:59까지입니다.");
    expect(rows[6]).toHaveTextContent("휴무(10:00 ~ 22:00 유지)");
    expect(rows[7]).toHaveTextContent("쓰이지 않는 줄");
    // Same 20 px rows as the textarea, offset by its 12 px padding.
    expect(rows[1]).toHaveStyle({ top: "32px", height: "20px" });

    expect(screen.getByTestId("mt-sc-summary")).toHaveTextContent("요약월~금 10:00 ~ 22:00 영업 · 토 오류 · 일 휴무");
    expect(screen.getByText("오류 1개")).toBeInTheDocument();
    expect(screen.getByText("주의 1개")).toBeInTheDocument();
    expect(screen.getByText("8번째 줄부터는 쓰이지 않습니다 (1줄).")).toBeInTheDocument();
  });

  it("follows the caret: highlight, strip label and values", () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);

    caretOnLine(1);
    expect(screen.getByTestId("mt-sc-caret-line")).toHaveAttribute("data-line", "1");
    expect(screen.getByRole("group", { name: "2번째 줄 값 (화)" })).toBeInTheDocument();
    expect(openInput()).toHaveValue("10:00");
    expect(closeInput()).toHaveValue("22:00");
    expect(closedSwitch()).toHaveAttribute("aria-checked", "false");

    caretOnLine(6);
    expect(screen.getByRole("group", { name: "7번째 줄 값 (일)" })).toBeInTheDocument();
    expect(closedSwitch()).toHaveAttribute("aria-checked", "true");

    caretOnLine(5);
    expect(closeInput()).toHaveValue("24:00");
    expect(screen.getByRole("group", { name: "6번째 줄 값 (토)" })).toHaveTextContent("마감 24:00은 쓸 수 없습니다.");
  });

  it("rewrites only the caret line's time from the strip, keeping CRLF", () => {
    const crlf = SAMPLE.replace(/\n/g, "\r\n") + "\r\n";
    render(<FileEditor deviceId={3} />);
    open(crlf);
    caretOnLine(5);

    fireEvent.change(closeInput(), { target: { value: "23:00" } });
    expect(content()).toBe(crlf.replace("10:00,24:00,1", "10:00,23:00,1"));
    expect(readings()[5]?.dataset.kind).toBe("open");
    expect(screen.getByTestId("mt-sc-caret-line")).toHaveAttribute("data-line", "5");

    fireEvent.change(openInput(), { target: { value: "09:30" } });
    expect(content()).toBe(crlf.replace("10:00,24:00,1", "09:30,23:00,1"));
    expect(screen.queryByText(/^오류/)).not.toBeInTheDocument();
  });

  it("flips 영업 여부 with the 휴무 switch and keeps the times", () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);
    caretOnLine(1);

    fireEvent.click(closedSwitch());
    expect(content().split("\n")[1]).toBe("10:00,22:00,0");
    expect(closedSwitch()).toHaveAttribute("aria-checked", "true");
    expect(readings()[1]).toHaveTextContent("휴무(10:00 ~ 22:00 유지)");

    fireEvent.click(closedSwitch());
    expect(content()).toBe(SAMPLE);
  });

  it("shares one undo history between typing and strip edits, with the keyboard shortcuts", () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);
    expect(undoButton()).toHaveAttribute("aria-disabled", "true");

    const typed = `${SAMPLE}\n`;
    fireEvent.change(textarea(), { target: { value: typed } });
    now += COALESCE_MS + 1;
    caretOnLine(0);
    fireEvent.click(closedSwitch());
    const edited = content();

    fireEvent.click(undoButton());
    expect(content()).toBe(typed);
    fireEvent.click(undoButton());
    expect(content()).toBe(SAMPLE);
    expect(undoButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(redoButton());
    fireEvent.click(redoButton());
    expect(content()).toBe(edited);

    fireEvent.keyDown(textarea(), { key: "z", ctrlKey: true });
    expect(content()).toBe(typed);
    fireEvent.keyDown(openInput(), { key: "y", ctrlKey: true });
    expect(content()).toBe(edited);
    fireEvent.keyDown(textarea(), { key: "z", ctrlKey: true });
    fireEvent.keyDown(closedSwitch(), { key: "Z", ctrlKey: true, shiftKey: true });
    expect(content()).toBe(edited);
  });

  it("keeps the keyboard shortcuts after ↶ / ↷ turned themselves off, and not inside the save dialog", () => {
    /** A real click, then the browser's focus fixup: a focused control that turned `disabled` drops focus to <body>. */
    const press = (element: HTMLElement) => {
      act(() => element.focus());
      fireEvent.click(element);
      if ((document.activeElement as HTMLButtonElement | null)?.disabled) act(() => (document.activeElement as HTMLElement).blur());
    };
    const keyOnFocus = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement ?? document.body, init);
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);
    caretOnLine(1);
    fireEvent.change(closeInput(), { target: { value: "21:30" } });
    const edited = content();
    expect(edited.split("\n")[1]).toBe("10:00,21:30,1");

    press(undoButton());
    expect(content()).toBe(SAMPLE);
    expect(undoButton()).toHaveAttribute("aria-disabled", "true");
    expect(undoButton()).toHaveFocus();
    keyOnFocus({ key: "y", ctrlKey: true });
    expect(content()).toBe(edited);

    press(undoButton());
    keyOnFocus({ key: "Z", ctrlKey: true, shiftKey: true });
    expect(content()).toBe(edited);
    expect(redoButton()).toHaveAttribute("aria-disabled", "true");

    press(undoButton());
    press(redoButton());
    expect(content()).toBe(edited);
    expect(redoButton()).toHaveFocus();
    keyOnFocus({ key: "z", ctrlKey: true });
    expect(content()).toBe(SAMPLE);
    keyOnFocus({ key: "y", ctrlKey: true });
    expect(content()).toBe(edited);

    // The error-save dialog sits outside the editor frame: Ctrl+Z there leaves the file alone.
    fireEvent.click(saveButton());
    const cancel = within(screen.getByRole("dialog")).getByRole("button", { name: "취소" });
    fireEvent.keyDown(cancel, { key: "z", ctrlKey: true });
    expect(content()).toBe(edited);
  });

  it("disables the strip on lines 8+, on an empty file and on a file that is not a schedule", () => {
    render(<FileEditor deviceId={3} />);
    open(`${CLEAN}\nextra`);
    caretOnLine(7);
    expect(screen.getByRole("group", { name: "8번째 줄 값" })).toBeInTheDocument();
    expect(openInput()).toBeDisabled();
    expect(closeInput()).toBeDisabled();
    expect(closedSwitch()).toBeDisabled();

    open("");
    expect(screen.getByText("파일이 비어 있습니다.")).toBeInTheDocument();
    expect(openInput()).toBeDisabled();
    expect(readings().slice(0, 7).every((row) => row.dataset.kind === "missing")).toBe(true);
    expect(screen.getByText("오류 7개")).toBeInTheDocument();

    open("Mon=0900");
    expect(screen.getByText("요일별 운영시간 형식으로 읽을 수 없습니다. 원본 텍스트만 고칠 수 있습니다.")).toBeInTheDocument();
    expect(openInput()).toBeDisabled();
    expect(closedSwitch()).toBeDisabled();
    expect(screen.queryByTestId("mt-sc-summary")).not.toBeInTheDocument();
    expect(textarea()).toHaveValue("Mon=0900");
  });

  it("opens the compare dialog on Save, with the days in the gutter, and sends only from it", async () => {
    const edited = CLEAN.replace(/^(.*\n)10:00,22:00,1/, "$110:00,22:00,0");
    render(<FileEditor deviceId={3} />);
    open(edited, PATH, CLEAN);

    fireEvent.click(saveButton());
    expect(saveFile).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "MT_SC.TXT 변경 내용 확인" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(dialog).queryByTestId("file-compare-error-banner")).not.toBeInTheDocument();
    const changed = dialog.querySelector<HTMLElement>('tr[data-kind="modified"]');
    expect(changed).not.toBeNull();
    expect(within(changed!).getAllByTestId("gutter-left")[0]).toHaveTextContent("화~");
    expect(within(changed!).getAllByTestId("gutter-right")[0]).toHaveTextContent("화~");
    expect(dialog.querySelector('tr[data-kind="same"]')).toHaveTextContent("월");

    fireEvent.click(within(dialog).getByRole("button", { name: "보내기" }));
    expect(saveFile).toHaveBeenCalledWith(3);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("does not warn for a file that is not a schedule", () => {
    render(<FileEditor deviceId={3} />);
    open("Mon=0900", PATH, "Mon=0800");
    fireEvent.click(saveButton());
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByTestId("file-compare-error-banner")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "보내기" })).toBeInTheDocument();
  });

  it("warns about lines in error in the one compare dialog, marks them and sends only on confirm", async () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE, PATH, CLEAN);

    fireEvent.click(saveButton());
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    const dialog = screen.getByRole("dialog", { name: "MT_SC.TXT 변경 내용 확인" });
    expect(within(dialog).getByTestId("file-compare-error-banner")).toHaveTextContent(
      "해석할 수 없는 줄이 1개 있습니다. 장치는 이 줄을 운영시간으로 읽지 못할 수 있습니다.",
    );
    // Saturday (line 6) is the bad line: its to-send gutter carries the ✕.
    const marks = Array.from(dialog.querySelectorAll<HTMLElement>("[data-error-mark]"));
    expect(marks).toHaveLength(1);
    expect(marks[0].closest("td")).toHaveTextContent("토✕");
    expect(within(dialog).queryByRole("button", { name: "보내기" })).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(saveFile).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "오류 포함 보내기" }));
    expect(saveFile).toHaveBeenCalledWith(3);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps Save off while the read is save-blocked", () => {
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);
    act(() => useDeviceDetailStore.setState({ isFileSaveBlocked: true }));
    expect(saveButton()).toBeDisabled();
  });

  it("saves to a PC file as MT_SC.TXT with CRLF", async () => {
    vi.mocked(save).mockResolvedValueOnce("C:\\work\\MT_SC.TXT");
    vi.mocked(trafficExportLog).mockResolvedValueOnce(undefined);
    render(<FileEditor deviceId={3} />);
    open("10:00,22:00,1\n10:00,22:00,0\n");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "PC에 저장" }));
    });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "MT_SC.TXT" }));
    expect(trafficExportLog).toHaveBeenCalledWith("C:\\work\\MT_SC.TXT", "10:00,22:00,1\r\n10:00,22:00,0\r\n");
    expect(useToastStore.getState().toasts.at(-1)?.variant).toBe("success");
  });

  it("loads a PC file as one undoable step and copies everything", async () => {
    vi.mocked(writeText).mockResolvedValue(undefined);
    render(<FileEditor deviceId={3} />);
    open(SAMPLE);
    const input = screen.getByLabelText<HTMLInputElement>("PC에서 불러오기", { selector: "input" });

    await act(async () => {
      fireEvent.change(input, { target: { files: [textFile(CLEAN.replace(/\n/g, "\r\n"), "MT_SC.TXT")] } });
    });
    expect(content()).toBe(CLEAN);
    expect(screen.queryByText(/^오류/)).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전체 복사" }));
    });
    expect(writeText).toHaveBeenCalledWith(CLEAN);

    fireEvent.click(undoButton());
    expect(content()).toBe(SAMPLE);
  });

  it("names BOM, padding, whitespace and missing days in the alerts", () => {
    render(<FileEditor deviceId={3} />);
    open("\uFEFF9:00 , 22:00,1\n10:00,22:00,1");

    expect(screen.getByText("파일 맨 앞에 BOM 문자가 있습니다. 장치가 첫 줄을 읽지 못할 수 있습니다.")).toBeInTheDocument();
    expect(screen.getByText("3번째 줄(수)이 없습니다. 월~일 7줄이 있어야 합니다.")).toBeInTheDocument();
    expect(screen.getByText("오류 5개")).toBeInTheDocument();
    expect(screen.getByText("주의 3개")).toBeInTheDocument();
    caretOnLine(0);
    const strip = screen.getByRole("group", { name: "1번째 줄 값 (월)" });
    expect(strip).toHaveTextContent("쉼표 앞뒤에 공백이 있습니다.");
    expect(strip).toHaveTextContent("오픈 시간은 두 자리 HH:MM으로 쓰는 것이 안전합니다 (9:00 → 09:00).");
    expect(openInput()).toHaveValue("09:00");

    fireEvent.change(closeInput(), { target: { value: "21:00" } });
    expect(content()).toBe("\uFEFF9:00 , 21:00,1\n10:00,22:00,1");
  });
});
