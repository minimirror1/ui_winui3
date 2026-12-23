import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { trafficExportLog } from "@/ipc/diagnostics";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { useToastStore } from "@/stores/toastStore";
import { FileEditor } from "./FileEditor";
import { COALESCE_MS } from "./useEditHistory";

vi.mock("@/ipc/device");
vi.mock("@/ipc/diagnostics");
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));

const SAMPLE = [
  "AC2,2.5,CCW,1200,0,50,2048,199,1,0",
  "DXL2,4.7,CW,9000,715,3,2283,2053,1928,1",
  "DXL2,4.1,CCW,550,0,1,0,1770,0,1",
  "",
].join("\n");

let now = 1_000_000;

function open(path: string, content: string) {
  const name = path.split(/[\\/]/).pop() ?? path;
  act(() => {
    useDeviceDetailStore.setState({
      selectedFile: { name, path, isDirectory: false, size: content.length, children: [] },
      fileContent: content,
      fileOriginalContent: content,
      fileSaveToken: "token",
      isFileSaveBlocked: false,
    });
  });
}

const content = () => useDeviceDetailStore.getState().fileContent;
const textarea = () => screen.getByLabelText<HTMLTextAreaElement>("파일 내용");
const field = (label: string | RegExp) => screen.getByLabelText<HTMLInputElement>(label);
const undoButton = () => screen.getByRole("button", { name: "실행 취소" });
const redoButton = () => screen.getByRole("button", { name: "다시 실행" });
const valuesGroup = () => screen.getByRole("group", { name: /번째 줄 값/ });
const toggle = (label: string) => screen.getByRole("group", { name: label });
const option = (label: string, name: string) => within(toggle(label)).getByRole("button", { name });
const pressed = (label: string) =>
  within(toggle(label))
    .queryAllByRole("button", { pressed: true })
    .map((button) => button.textContent);
const shownFields = () => valuesGroup().querySelectorAll("[data-field]");

/** Puts the caret at `offset` in the textarea, as a click would. */
function caretAt(offset: number) {
  const box = textarea();
  box.setSelectionRange(offset, offset);
  fireEvent.select(box);
}

/** jsdom File lacks text(); real browsers have it. */
function textFile(contents: string, name: string): File {
  const file = new File([contents], name, { type: "text/plain" });
  Object.defineProperty(file, "text", { configurable: true, value: async () => contents });
  return file;
}

/** Moves the clock past the typing-coalesce window so the next edit is its own undo step. */
function pause() {
  now += COALESCE_MS + 1;
}

describe("FileEditor", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.mocked(save).mockReset();
    vi.mocked(writeText).mockReset();
    vi.mocked(trafficExportLog).mockReset();
  });

  afterEach(() => {
    act(() => {
      useDeviceDetailStore.getState().reset();
      useToastStore.setState({ toasts: [] });
    });
    vi.restoreAllMocks();
  });

  describe("any file", () => {
    it("puts 검증 and 장치에 저장 in the title row with the file name, the file toolbar under it, above the content", () => {
      render(<FileEditor deviceId={3} />);
      open("Motion/NOTE.TXT", "hello");

      const heading = screen.getByRole("heading", { name: "NOTE.TXT" });
      const verify = screen.getByRole("button", { name: "검증" });
      const saveToDevice = screen.getByRole("button", { name: "장치에 저장" });
      const row = verify.parentElement?.parentElement;
      expect(row).toContainElement(heading);
      expect(row).toContainElement(saveToDevice);
      expect(row).toHaveTextContent("Motion/");
      const toolbar = screen.getByRole("toolbar", { name: "파일 도구" });
      expect(row).not.toContainElement(toolbar);
      expect(saveToDevice.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(toolbar.compareDocumentPosition(textarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(saveToDevice).toBeEnabled();
      // A plain file gets the same tools, but none of the MT_ST value fields.
      expect(within(toolbar).getByRole("button", { name: "PC에 저장" })).toBeEnabled();
      expect(screen.queryByRole("group", { name: /번째 줄 값/ })).not.toBeInTheDocument();
    });

    it("keeps Save off while the read is save-blocked, and both off with no file", () => {
      render(<FileEditor deviceId={3} />);
      expect(screen.getByRole("button", { name: "검증" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();

      open("Setting/MT_ST.TXT", SAMPLE);
      act(() => useDeviceDetailStore.setState({ isFileSaveBlocked: true }));
      expect(screen.getByRole("button", { name: "검증" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "장치에 저장" })).toBeDisabled();
    });

    it("takes Ctrl+Z from the browser in a plain file too", () => {
      render(<FileEditor deviceId={3} />);
      open("Motion/NOTE.TXT", "hello");
      fireEvent.change(textarea(), { target: { value: "hello!" } });
      const event = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        textarea().dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(content()).toBe("hello");
    });
  });

  describe("Setting/MT_ST.TXT", () => {
    it("shows the MT_ST tools for the motor settings file only, matched case- and separator-insensitively", () => {
      render(<FileEditor deviceId={3} />);
      open("setting\\mt_st.txt", SAMPLE);
      for (const name of ["PC에 저장", "PC에서 불러오기", "전체 복사", "실행 취소", "다시 실행", "검증", "장치에 저장"]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
      expect(screen.getByRole("group", { name: "1번째 줄 값" })).toBeInTheDocument();

      // MT_SC.TXT has its own editor (MtScEditor.test.tsx): no motor-settings fields there.
      open("Setting/MT_SC.TXT", SAMPLE);
      expect(screen.queryByRole("group", { name: "1번째 줄 값" })).not.toBeInTheDocument();
      expect(screen.queryByLabelText("보드타입")).not.toBeInTheDocument();
      expect(screen.getByRole("group", { name: "1번째 줄 값 (월)" })).toBeInTheDocument();

      open("Motion/NOTE.TXT", SAMPLE);
      expect(screen.queryByRole("group", { name: /번째 줄 값/ })).not.toBeInTheDocument();
    });

    it("splits the caret line into labelled fields and highlights it", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);

      caretAt(SAMPLE.indexOf("DXL2,4.7") + 3);
      expect(screen.getByTestId("mt-st-caret-line")).toHaveAttribute("data-line", "1");
      expect(screen.getByRole("group", { name: "2번째 줄 값" })).toBeInTheDocument();
      expect(field("보드타입")).toHaveValue("DXL2");
      expect(field("아이디")).toHaveValue("4.7");
      expect(pressed("회전방향")).toEqual(["CW"]);
      expect(field("각도")).toHaveValue("9000");
      expect(screen.getByText("= 90.00°")).toBeInTheDocument();
      expect(field("초기위치")).toHaveValue("715");
      expect(pressed("모드")).toEqual(["3"]);
      expect(field("min")).toHaveValue("2283");
      expect(field("ref_position")).toHaveValue("2053");
      expect(field("max")).toHaveValue("1928");
      expect(field("초기화순서")).toHaveValue("1");
    });

    it("editing a field rewrites that field of the caret line only, and keeps the caret line", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);
      caretAt(SAMPLE.indexOf("DXL2,4.7"));

      fireEvent.change(field("초기위치"), { target: { value: "8,00" } });

      expect(content()).toBe(SAMPLE.replace("DXL2,4.7,CW,9000,715,", "DXL2,4.7,CW,9000,800,"));
      expect(screen.getByTestId("mt-st-caret-line")).toHaveAttribute("data-line", "1");
      expect(field("초기위치")).toHaveValue("800");
    });

    it("keeps CRLF content's other lines and endings intact on a field edit", () => {
      const crlf = "AC2,1,CW,0,0,1,0,0,0,1\r\nDXL2,2,CW,0,0,1,0,0,0,1\r\n";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", crlf);
      caretAt(textarea().value.indexOf("DXL2"));

      fireEvent.change(field("아이디"), { target: { value: "9" } });
      expect(content()).toBe("AC2,1,CW,0,0,1,0,0,0,1\r\nDXL2,9,CW,0,0,1,0,0,0,1\r\n");
    });

    it("disables the fields the DXL2 mode ignores, and follows a mode change without touching them", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);

      caretAt(SAMPLE.indexOf("DXL2,4.7")); // mode 3
      expect(option("회전방향", "CW")).toBeDisabled();
      expect(option("회전방향", "CCW")).toBeDisabled();
      expect(field("각도")).toBeDisabled();
      expect(field("각도").closest("[title]")).toHaveAttribute("title", "이 모드에서는 사용하지 않는 칸입니다.");
      for (const label of ["보드타입", "아이디", "초기위치", "min", "ref_position", "max", "초기화순서"]) {
        expect(field(label)).toBeEnabled();
      }

      fireEvent.click(option("모드", "1"));
      expect(content()).toBe(SAMPLE.replace("715,3,2283", "715,1,2283"));
      expect(pressed("모드")).toEqual(["1"]);
      expect(option("회전방향", "CW")).toBeEnabled();
      expect(field("각도")).toBeEnabled();
      expect(field("min")).toBeDisabled();
      expect(field("min")).toHaveValue("2283");
      expect(field("ref_position")).toBeEnabled();
      expect(field("max")).toBeDisabled();
      expect(field("초기화순서")).toBeEnabled();

      fireEvent.click(option("모드", "2"));
      expect(field("각도")).toBeDisabled();
      expect(field("ref_position")).toBeDisabled();
      expect(field("min")).toBeEnabled();
      expect(field("초기화순서")).toBeEnabled();

      caretAt(0);
      for (const input of valuesGroup().querySelectorAll("input, button")) {
        expect(input).toBeEnabled();
      }
    });

    it("labels the fields by board type, with ZER's unused field disabled and RC's note", () => {
      const lines = "RC,1.2\nZER,1.3,CW,9000,2048,100,10,0\nDXL,3.2,CW,9000,2048,1024,1";
      const note = "RC 초기위치는 2048로 고정됩니다.";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", lines);

      caretAt(0);
      expect(shownFields()).toHaveLength(2);
      expect(screen.getByText(note)).toBeInTheDocument();

      caretAt(lines.indexOf("ZER"));
      expect(screen.queryByText(note)).not.toBeInTheDocument();
      expect(pressed("방향")).toEqual(["CW"]);
      expect(field("센서(미사용)")).toBeDisabled();
      expect(field("센서(미사용)").closest("[title]")).toHaveAttribute("title", "ZER는 사용하지 않는 칸입니다.");
      expect(field("가속 카운트")).toBeEnabled();

      caretAt(lines.indexOf("DXL"));
      expect(pressed("원점 방향")).toEqual(["CW"]);
      expect(field("원점(Raw)")).toHaveValue("1024");
      expect(screen.getByText("= 90.0°")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "DXL2 매핑 미리보기" })).not.toBeInTheDocument();
    });

    it("edits the line through a toggle as its own undo step, pressing nothing for another value", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "AC,1.2,cw,9000,2048,100,1");

      expect(pressed("센서 방향")).toEqual([]);
      expect(toggle("센서 방향")).toHaveAttribute("data-invalid", "true");
      expect(option("센서 방향", "CW")).toHaveAttribute("type", "button");

      fireEvent.click(option("센서 방향", "CCW"));
      fireEvent.click(option("센서", "0"));
      expect(content()).toBe("AC,1.2,CCW,9000,2048,100,0");
      expect(pressed("센서 방향")).toEqual(["CCW"]);
      fireEvent.click(undoButton());
      expect(content()).toBe("AC,1.2,CCW,9000,2048,100,1");
    });

    it("steps a numeric field with the arrow keys, clamped, and leaves other values to the browser", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "AC,1.2,CW,9000,4090,abc,1");

      expect(fireEvent.keyDown(field("초기위치"), { key: "ArrowUp" })).toBe(false);
      expect(field("초기위치")).toHaveValue("4091");
      fireEvent.keyDown(field("초기위치"), { key: "ArrowUp", shiftKey: true });
      expect(field("초기위치")).toHaveValue("4095");
      fireEvent.keyDown(field("초기위치"), { key: "ArrowDown", shiftKey: true });
      expect(content()).toBe("AC,1.2,CW,9000,4085,abc,1");

      expect(fireEvent.keyDown(field("감속비"), { key: "ArrowUp" })).toBe(true);
      expect(fireEvent.keyDown(field("아이디"), { key: "ArrowUp" })).toBe(true);
      expect(content()).toBe("AC,1.2,CW,9000,4085,abc,1");
    });

    it("reports the caret line's problems and the file's, without blocking a save", () => {
      const lines = "DXL2,4.7,CW,9000,715,3,2283,2053,1928,1\nAC,1,cw,9000,5000,100,1\nRC,1.2,9\n\nfoo, bar";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", lines);
      const verdict = () => screen.queryByTestId("mt-st-line-check");

      expect(verdict()).toHaveTextContent("형식이 맞습니다 (10칸)");
      expect(screen.getByTestId("mt-st-file-check")).toHaveTextContent("전체 2개 줄에 형식 오류가 있습니다.");

      caretAt(lines.indexOf("AC,"));
      expect(verdict()).toHaveTextContent("2번째 칸 아이디: 그룹.모터 형식(예: 4.7)으로 적습니다.");
      expect(verdict()).toHaveTextContent("3번째 칸 센서 방향: 대문자 CW 또는 CCW로 적습니다.");
      expect(verdict()).toHaveTextContent("외 1건");
      expect(field("아이디")).toHaveAttribute("aria-invalid", "true");
      expect(field("초기위치")).toHaveAttribute("aria-invalid", "true");
      expect(field("감속비")).not.toHaveAttribute("aria-invalid");

      caretAt(lines.indexOf("RC,"));
      expect(verdict()).toHaveTextContent("칸 수가 다릅니다. 2칸이어야 하는데 지금 3칸입니다.");

      caretAt(lines.indexOf("foo"));
      expect(verdict()).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "장치에 저장" }));
      expect(screen.getByTestId("file-compare-error-banner")).toHaveTextContent("해석할 수 없는 줄이 2개 있습니다.");
      expect(screen.getByRole("button", { name: /보내기/ })).toBeEnabled();
    });

    it("previews where a DXL2 line's commands land", () => {
      const lines = "DXL2,4.5,CCW,2500,2048,4,1830,2123,2230,0\nDXL2,4.7,CCW,10,2048,3,2000,1926,2190,0";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", lines);
      const preview = () => screen.getByRole("group", { name: "DXL2 매핑 미리보기" });
      const points = () => within(preview()).getAllByTestId("mt-st-dxl2-point").map((point) => point.textContent);

      expect(points()).toEqual(["명령 0 → 2265", "명령 2048 → 2123", "명령 4095 → 1981", "초기위치 2048 → 2123"]);
      expect(preview()).toHaveTextContent("모드 4:");
      expect(preview()).toHaveTextContent("CW/CCW는 시계 방향이 아니라 엔코더값 증감 방향입니다.");

      caretAt(lines.indexOf("DXL2,4.7"));
      expect(preview()).toHaveTextContent("ref_position이 min과 max 사이에 있지 않습니다.");

      fireEvent.change(field("max"), { target: { value: "" } });
      expect(points()).toEqual(["명령 0 → —", "명령 2048 → —", "명령 4095 → —", "초기위치 2048 → —"]);
    });

    it("handles short, long, empty and malformed lines without losing data", () => {
      const odd = "DXL2,4.7\nA,B,C,D,E,F,G,H,I,J,K,L\n\n,,,";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", odd);

      caretAt(0);
      expect(valuesGroup().querySelectorAll("input")).toHaveLength(2);
      expect(field("보드타입")).toHaveValue("DXL2");

      caretAt(odd.indexOf("A,B"));
      expect(field("필드 12")).toHaveValue("L");
      fireEvent.change(field("필드 12"), { target: { value: "LL" } });
      expect(content()).toBe("DXL2,4.7\nA,B,C,D,E,F,G,H,I,J,K,LL\n\n,,,");

      caretAt(textarea().value.indexOf("\n\n") + 1);
      const empties = valuesGroup().querySelectorAll("input");
      expect(empties).toHaveLength(10);
      for (const input of empties) expect(input).toBeDisabled();

      caretAt(textarea().value.length);
      expect(valuesGroup().querySelectorAll("input")).toHaveLength(4);
      expect(screen.queryByLabelText("min")).not.toBeInTheDocument();
      fireEvent.change(field("필드 3"), { target: { value: "CW" } });
      expect(content()).toBe("DXL2,4.7\nA,B,C,D,E,F,G,H,I,J,K,LL\n\n,,CW,");
    });

    it("shares one undo history between typing and field edits", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);
      expect(undoButton()).toHaveAttribute("aria-disabled", "true");
      expect(redoButton()).toHaveAttribute("aria-disabled", "true");

      const typed = `X${SAMPLE}`;
      fireEvent.change(textarea(), { target: { value: typed } });
      pause();
      caretAt(typed.indexOf("DXL2,4.7"));
      fireEvent.click(option("모드", "1"));
      const edited = content();
      expect(undoButton()).not.toHaveAttribute("aria-disabled");

      fireEvent.click(undoButton());
      expect(content()).toBe(typed);
      expect(redoButton()).not.toHaveAttribute("aria-disabled");
      fireEvent.click(undoButton());
      expect(content()).toBe(SAMPLE);
      expect(undoButton()).toHaveAttribute("aria-disabled", "true");

      fireEvent.click(redoButton());
      fireEvent.click(redoButton());
      expect(content()).toBe(edited);
      expect(redoButton()).toHaveAttribute("aria-disabled", "true");
    });

    it("groups quick typing into one step and splits after a pause", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "a");
      fireEvent.change(textarea(), { target: { value: "ab" } });
      fireEvent.change(textarea(), { target: { value: "abc" } });
      pause();
      fireEvent.change(textarea(), { target: { value: "abcd" } });

      fireEvent.click(undoButton());
      expect(content()).toBe("abc");
      fireEvent.click(undoButton());
      expect(content()).toBe("a");
    });

    it("undoes with Ctrl+Z and redoes with Ctrl+Y / Ctrl+Shift+Z from the text and the fields", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);
      caretAt(0);
      fireEvent.change(field("아이디"), { target: { value: "9" } });
      const edited = content();

      const undoKey = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => {
        textarea().dispatchEvent(undoKey);
      });
      expect(undoKey.defaultPrevented).toBe(true);
      expect(content()).toBe(SAMPLE);

      fireEvent.keyDown(field("아이디"), { key: "y", ctrlKey: true });
      expect(content()).toBe(edited);
      fireEvent.keyDown(textarea(), { key: "z", ctrlKey: true });
      expect(content()).toBe(SAMPLE);
      fireEvent.keyDown(textarea(), { key: "Z", ctrlKey: true, shiftKey: true });
      expect(content()).toBe(edited);
    });

    it("starts the history over when another file is opened or the file is read again", () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);
      fireEvent.change(textarea(), { target: { value: "changed" } });
      expect(undoButton()).not.toHaveAttribute("aria-disabled");

      act(() => useDeviceDetailStore.setState({ fileContent: "fresh from the device" }));
      expect(undoButton()).toHaveAttribute("aria-disabled", "true");

      fireEvent.change(textarea(), { target: { value: "changed again" } });
      open("Motion/NOTE.TXT", "x");
      open("Setting/MT_ST.TXT", "changed again");
      expect(undoButton()).toHaveAttribute("aria-disabled", "true");
    });

    it("loads a PC file into the editor as one undoable step", async () => {
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", SAMPLE);
      const input = screen.getByLabelText<HTMLInputElement>("PC에서 불러오기", { selector: "input" });

      await act(async () => {
        fireEvent.change(input, { target: { files: [textFile("DXL2,1,CW,0,0,3\n", "mine.txt")] } });
      });
      expect(content()).toBe("DXL2,1,CW,0,0,3\n");
      expect(useToastStore.getState().toasts.at(-1)?.variant).toBe("success");

      fireEvent.click(undoButton());
      expect(content()).toBe(SAMPLE);
    });

    it.each([
      ["LF", "\n"],
      ["CRLF", "\r\n"],
      ["CR-only", "\r"],
    ])("loads a %s PC file as one motor per line, LF in the editor", async (_name, eol) => {
      const lines = ["AC2,2.5,CCW,1200,0,50,2048,199,1,0", "DXL2,4.7,CW,9000,715,3,2283,2053,1928,1", "DXL2,4.1,CCW,550,0,1,0,1770,0,1"];
      const loaded = lines.join("\n") + "\n";
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "old");
      const input = screen.getByLabelText<HTMLInputElement>("PC에서 불러오기", { selector: "input" });

      await act(async () => {
        fireEvent.change(input, { target: { files: [textFile(lines.join(eol) + eol, "MT_ST.TXT")] } });
      });
      expect(content()).toBe(loaded);
      expect(textarea().value.split("\n")).toEqual([...lines, ""]);

      caretAt(0);
      expect(shownFields()).toHaveLength(10);
      expect(screen.queryByLabelText("필드 11")).not.toBeInTheDocument();
      expect(screen.getByLabelText("보드타입", { selector: "input" })).toHaveValue("AC2");
      expect(pressed("센서")).toEqual(["0"]);

      caretAt(loaded.indexOf("DXL2,4.1"));
      expect(screen.getByTestId("mt-st-caret-line")).toHaveAttribute("data-line", "2");
      expect(screen.getByRole("group", { name: "3번째 줄 값" })).toBeInTheDocument();
      expect(shownFields()).toHaveLength(10);
      expect(field("아이디")).toHaveValue("4.1");
      expect(field("초기화순서")).toHaveValue("1");

      fireEvent.click(undoButton());
      expect(content()).toBe("old");
    });

    it("copies the whole content to the clipboard and shows a check instead of a toast", async () => {
      vi.mocked(writeText).mockResolvedValue(undefined);
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "a,b\r\nc,d");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "전체 복사" }));
      });
      expect(writeText).toHaveBeenCalledWith("a,b\nc,d");
      expect(useToastStore.getState().toasts).toHaveLength(0);
      expect(screen.getByRole("button", { name: "전체 복사" }).querySelector("[data-succeeded-check]")).not.toBeNull();
    });

    it("saves to a PC file through the save dialog, and does nothing when it is cancelled", async () => {
      vi.mocked(save).mockResolvedValueOnce(null);
      render(<FileEditor deviceId={3} />);
      open("Setting/MT_ST.TXT", "a,b\nc,d\n");

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "PC에 저장" }));
      });
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "MT_ST.TXT" }));
      expect(trafficExportLog).not.toHaveBeenCalled();

      vi.mocked(save).mockResolvedValueOnce("C:\\work\\MT_ST.TXT");
      vi.mocked(trafficExportLog).mockResolvedValueOnce(undefined);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "PC에 저장" }));
      });
      expect(trafficExportLog).toHaveBeenCalledWith("C:\\work\\MT_ST.TXT", "a,b\r\nc,d\r\n");
      expect(useToastStore.getState().toasts.at(-1)?.variant).toBe("success");

      vi.mocked(save).mockResolvedValueOnce("C:\\work\\MT_ST.TXT");
      vi.mocked(trafficExportLog).mockRejectedValueOnce(new Error("denied"));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "PC에 저장" }));
      });
      expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ message: "PC에 저장하지 못했습니다.", variant: "error" });
    });
  });
});
