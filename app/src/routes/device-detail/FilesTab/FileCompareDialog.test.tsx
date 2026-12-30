import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { hotkeyBlocked } from "@/shell/hotkeyGuard";
import { deferred } from "@/test/fixtures";
import type { SerialTransferProgressPayload } from "@/ipc/SerialTransferProgressPayload";
import type { SaveFileResult } from "@/stores/deviceDetail/types";
import { FAILED_SHOWN_MS, SHOW_AFTER_MS, useSerialProgressStore } from "@/stores/serialProgressStore";
import { useToastStore } from "@/stores/toastStore";
import { FileCompareDialog, type FileCompareDialogProps } from "./FileCompareDialog";

const OPEN = "10:00,22:00,1";
const DEVICE = [OPEN, OPEN, OPEN, OPEN, OPEN, "10:00,24:00,1", "10:00,22:00,0"].join("\n");
const TO_SEND = [OPEN, "10:00,22:00,0", OPEN, OPEN, "10:00,23:00,1", "11:00,20:00,1", "10:00,22:00,0"].join("\n");
const READ_AT = new Date(2026, 11, 20, 14, 2).getTime();

/** The dialog behind an opener button, as `FileEditorFrame` has it. */
function Harness(props: Partial<FileCompareDialogProps>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        장치에 저장
      </button>
      <FileCompareDialog
        open={open}
        onOpenChange={setOpen}
        deviceId={3}
        fileName="MT_SC.TXT"
        original={DEVICE}
        content={TO_SEND}
        readAt={READ_AT}
        onSend={async () => ({ ok: true })}
        onSent={() => setOpen(false)}
        {...props}
      />
    </>
  );
}

function openDialog(props: Partial<FileCompareDialogProps> = {}) {
  render(<Harness {...props} />);
  const opener = screen.getByRole("button", { name: "장치에 저장" });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole("dialog") };
}

const rows = (dialog: HTMLElement, kind: string) => Array.from(dialog.querySelectorAll<HTMLElement>(`tbody tr[data-kind="${kind}"]`));

describe("FileCompareDialog", () => {
  afterEach(() => {
    act(() => useToastStore.setState({ toasts: [] }));
  });

  it("compares the device copy and the content side by side, changed words marked", () => {
    const { dialog } = openDialog();

    expect(dialog).toHaveAccessibleName("MT_SC.TXT 변경 내용 확인");
    expect(dialog).toHaveTextContent("장치에 있는 현재 파일과 보낼 내용을 비교했습니다. 바뀐 줄을 확인한 뒤 보내기를 누르십시오.");
    // Focus starts on the title, so Enter cannot send by accident.
    expect(screen.getByRole("heading", { name: "MT_SC.TXT 변경 내용 확인" })).toHaveFocus();

    const summary = within(dialog).getByTestId("file-compare-summary");
    expect(summary).toHaveTextContent("~3 수정");
    expect(summary).toHaveTextContent("+0 추가");
    expect(summary).toHaveTextContent("−0 삭제");
    expect(summary).toHaveTextContent("3줄 수정");
    expect(summary).toHaveTextContent("변경 1 / 3");

    const headers = within(dialog).getAllByRole("columnheader");
    expect(headers[1]).toHaveTextContent("장치 현재");
    expect(headers[1]).toHaveTextContent("14:02에 읽음");
    expect(headers[3]).toHaveTextContent("보낼 내용");

    const modified = rows(dialog, "modified");
    expect(modified).toHaveLength(3);
    const saturday = modified[2];
    expect(Array.from(saturday.querySelectorAll("del")).map((node) => node.textContent)).toEqual(["10", "24"]);
    expect(Array.from(saturday.querySelectorAll("ins")).map((node) => node.textContent)).toEqual(["11", "20"]);
    expect(within(saturday).getAllByTestId("gutter-left")[0]).toHaveTextContent("6~");
    expect(rows(dialog, "same")).toHaveLength(4);
    expect(within(dialog).getByRole("button", { name: "보내기" })).toBeEnabled();
  });

  it("blocks the device detail shortcuts (1–5, [ ]) while open", () => {
    const key = () => new KeyboardEvent("keydown", { key: "]", code: "BracketRight" });
    render(<Harness />);
    expect(hotkeyBlocked(key())).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "장치에 저장" }));
    expect(hotkeyBlocked(key())).toBe(true);
  });

  it("uses the editor's line labels in both gutters", () => {
    const days = ["월", "화", "수", "목", "금", "토", "일"];
    const { dialog } = openDialog({ getLineLabel: (index) => days[index] ?? String(index + 1) });
    const tuesday = rows(dialog, "modified")[0];
    expect(within(tuesday).getByTestId("gutter-left")).toHaveTextContent("화~");
    expect(within(tuesday).getByTestId("gutter-right")).toHaveTextContent("화~");
  });

  it("shows removals and additions against a hatched empty cell, and a whitespace-only edit", () => {
    const before = ["# boot log", "debug=1", "motor init ok", "tick 1", "mode=auto", "end"].join("\n");
    const after = ["# boot log", "motor init ok", "tick 1", "sync ok", "mode=auto\t ", "end"].join("\n");
    const { dialog } = openDialog({ fileName: "BOOT.TXT", original: before, content: after });

    const summary = within(dialog).getByTestId("file-compare-summary");
    expect(summary).toHaveTextContent("~1 수정");
    expect(summary).toHaveTextContent("+1 추가");
    expect(summary).toHaveTextContent("−1 삭제");
    expect(summary).toHaveTextContent("공백만 변경 1");

    const [removed] = rows(dialog, "removed");
    expect(within(removed).getByTestId("gutter-left")).toHaveTextContent("2−");
    expect(removed.querySelector("td[data-empty]")).not.toBeNull();
    const [added] = rows(dialog, "added");
    expect(within(added).getByTestId("gutter-right")).toHaveTextContent("4+");
    expect(added.querySelector("td[data-empty]")).not.toBeNull();

    const [whitespace] = rows(dialog, "modified");
    expect(whitespace).toHaveTextContent("공백만 변경");
    expect(whitespace.querySelector("ins")).toHaveTextContent("→·");
  });

  it("names a final line break and BOM that differ", () => {
    const { dialog } = openDialog({ original: "﻿a\nb", content: "a\nb\n" });
    const summary = within(dialog).getByTestId("file-compare-summary");
    expect(summary).toHaveTextContent("마지막 줄바꿈 추가");
    expect(summary).toHaveTextContent("BOM 삭제");
    expect(within(dialog).queryByText(/변경된 내용이 없습니다/)).not.toBeInTheDocument();
  });

  it("steps through the changes with wrap-around", () => {
    const { dialog } = openDialog();
    const position = () => within(dialog).getByText(/^변경 \d \/ 3$/);
    const active = () => dialog.querySelector<HTMLElement>("tr[data-change-index][class*='outline']")?.dataset.changeIndex;

    expect(active()).toBe("0");
    fireEvent.click(within(dialog).getByRole("button", { name: "다음 변경" }));
    expect(position()).toHaveTextContent("변경 2 / 3");
    expect(active()).toBe("1");
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 변경" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 변경" }));
    expect(position()).toHaveTextContent("변경 3 / 3");
    expect(active()).toBe("2");
  });

  it("says when nothing changed, focuses 닫기 and still allows sending again", async () => {
    const onSend = vi.fn(async (): Promise<SaveFileResult> => ({ ok: true }));
    const { dialog } = openDialog({ content: DEVICE.replace(/\n/g, "\r\n"), onSend });

    expect(dialog).toHaveTextContent("변경된 내용이 없습니다.");
    expect(dialog).toHaveTextContent("보낼 내용이 장치의 파일과 같습니다.");
    expect(dialog.querySelector("table")).toBeNull();
    expect(within(dialog).queryByText(/^변경 \d/)).not.toBeInTheDocument();
    // The footer's 닫기 (the header × has the same name).
    const close = within(dialog).getAllByRole("button", { name: "닫기" }).at(-1);
    expect(close).toHaveFocus();
    expect(within(dialog).queryByRole("button", { name: "보내기" })).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "그대로 다시 보내기" }));
    });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("refuses content over 2047 bytes (counted as the device stores it: CRLF, UTF-8)", () => {
    const onSend = vi.fn(async (): Promise<SaveFileResult> => ({ ok: true }));
    const { dialog } = openDialog({ content: `${"x".repeat(2000)}\n${"가".repeat(20)}`, onSend });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "보낼 내용이 2,062바이트로, 장치가 받을 수 있는 최대 2,047바이트를 넘습니다. 내용을 줄인 뒤 다시 시도하십시오.",
    );
    const send = within(dialog).getByRole("button", { name: "보내기" });
    expect(send).toBeDisabled();
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("turns the send button into 오류 포함 보내기 with a warning and marks the lines in error", () => {
    const { dialog } = openDialog({ content: DEVICE.replace("10:00,22:00,0", "10:00,21:00,0"), saveWarning: { count: 1, lines: [5] } });

    expect(within(dialog).getByTestId("file-compare-error-banner")).toHaveTextContent(
      "해석할 수 없는 줄이 1개 있습니다. 장치는 이 줄을 운영시간으로 읽지 못할 수 있습니다.",
    );
    const send = within(dialog).getByRole("button", { name: "오류 포함 보내기" });
    expect(send.className).toContain("--danger");
    // Line 6 is unchanged, so both of its gutters carry the ✕.
    const marks = Array.from(dialog.querySelectorAll<HTMLElement>("[data-error-mark]"));
    expect(marks).toHaveLength(2);
    expect(marks.every((mark) => mark.closest("tr")?.dataset.kind === "same")).toBe(true);
  });

  it.each([
    ["취소", (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "취소" }))],
    ["×", (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }))],
    ["Esc", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["the backdrop", (dialog: HTMLElement) => fireEvent.click(dialog.previousElementSibling!)],
  ])("closes unsent on %s and gives the focus back to 장치에 저장", (_, close) => {
    const onSend = vi.fn(async (): Promise<SaveFileResult> => ({ ok: true }));
    const { opener, dialog } = openDialog({ onSend });

    close(dialog);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();
  });

  it("locks every way out while sending, then closes on success", async () => {
    const pending = deferred<SaveFileResult>();
    const onSent = vi.fn();
    function Sending() {
      const [open, setOpen] = useState(true);
      return (
        <FileCompareDialog
          open={open}
          onOpenChange={setOpen}
          deviceId={3}
          fileName="MT_SC.TXT"
          original={DEVICE}
          content={TO_SEND}
          readAt={READ_AT}
          onSend={() => pending.promise}
          onSent={() => {
            onSent();
            setOpen(false);
          }}
        />
      );
    }
    render(<Sending />);
    const dialog = screen.getByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "보내기" }));
    const sending = within(dialog).getByRole("button", { name: "보내는 중…" });
    expect(sending).toHaveAttribute("aria-busy", "true");
    expect(dialog.querySelector("[data-dialog-body]")).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "취소" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "닫기" })).toBeDisabled();

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(dialog.previousElementSibling!);
    fireEvent.click(sending);
    expect(screen.getByRole("dialog")).toBe(dialog);

    await act(async () => pending.resolve({ ok: true }));
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays open with the failure inline (details folded) and lets the user send again", async () => {
    const onSend = vi
      .fn<() => Promise<SaveFileResult>>()
      .mockImplementationOnce(async () => {
        // What `ipc/invoke.ts` does on a failed command: the toast must not pop over the dialog.
        useToastStore.getState().show("명령을 마치지 못했습니다.", { variant: "error", detail: "No response" });
        return { ok: false, message: { key: "DeviceDetail_Files_SaveFailed", detail: "No response from device." } };
      })
      .mockResolvedValueOnce({ ok: true });
    const onSent = vi.fn();
    const { dialog } = openDialog({ onSend, onSent });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "보내기" }));
    });
    const alert = within(dialog).getByRole("alert");
    expect(alert).toHaveTextContent("파일을 저장하지 못했습니다.");
    fireEvent.click(within(alert).getByRole("button", { name: "자세히" }));
    expect(alert).toHaveTextContent("No response from device.");
    expect(useToastStore.getState().toasts.every((toast) => toast.silent)).toBe(true);
    expect(onSent).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "보내기" }));
    });
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});

describe("FileCompareDialog — progress of its own save", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    act(() => {
      useSerialProgressStore.getState().reset();
      useToastStore.setState({ toasts: [] });
    });
    vi.useRealTimers();
  });

  /** One `serial://transfer-progress` event. Backend ids only grow. */
  function exchange(payload: Partial<SerialTransferProgressPayload> = {}) {
    act(() =>
      useSerialProgressStore.getState().applyExchange({
        id: 10,
        deviceId: 3,
        command: "SAVE_FILE",
        direction: "tx",
        done: 1,
        total: 40,
        outcome: null,
        ...payload,
      }),
    );
  }
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const bar = () => within(screen.getByRole("dialog")).queryByRole("progressbar");

  /** Opens the dialog and presses 보내기; every send waits for `answer`. */
  function startSend() {
    const answers: ((result: SaveFileResult) => void)[] = [];
    const onSend = vi.fn(() => new Promise<SaveFileResult>((resolve) => answers.push(resolve)));
    const { dialog } = openDialog({ onSend });
    const press = () => fireEvent.click(within(dialog).getByRole("button", { name: "보내기" }));
    press();
    return { dialog, onSend, press, answer: (result: SaveFileResult) => act(async () => answers.shift()?.(result)) };
  }
  const FAILED: SaveFileResult = { ok: false, message: { key: "DeviceDetail_Files_SaveFailed" } };

  it("shows percent, packets and a named progressbar outside the buttons, and closes when saved", async () => {
    const { dialog, answer } = startSend();
    expect(bar()).toBeNull();

    exchange();
    advance(SHOW_AFTER_MS - 1);
    expect(bar()).toBeNull();
    advance(1);
    exchange({ done: 20 });

    const progress = bar()!;
    expect(progress).toHaveAccessibleName("파일 저장 중 · 장치 3");
    expect(progress).toHaveAttribute("aria-valuenow", "50");
    expect(progress).toHaveAttribute("aria-valuemin", "0");
    expect(progress).toHaveAttribute("aria-valuemax", "100");
    expect(progress.closest("button")).toBeNull();
    const row = within(dialog).getByTestId("file-save-progress");
    expect(row).toHaveTextContent("파일 저장 중");
    expect(row).toHaveTextContent("20/40 패킷");
    expect(row).toHaveTextContent("50%");
    // In the footer, beside the send button.
    expect(row.parentElement).toContainElement(within(dialog).getByRole("button", { name: "보내는 중…" }));

    // All sent is not saved yet.
    exchange({ done: 40 });
    expect(bar()).toHaveAttribute("aria-valuenow", "99");

    exchange({ done: 40, outcome: "ok" });
    await answer({ ok: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each<[string, Partial<SerialTransferProgressPayload>]>([
    ["another device's save", { deviceId: 4 }],
    ["a read of the same device", { command: "GET_FILE", direction: "rx" }],
    ["a verify of the same device", { command: "VERIFY_FILE" }],
  ])("ignores %s", (_, payload) => {
    startSend();
    exchange(payload);
    advance(SHOW_AFTER_MS);
    expect(useSerialProgressStore.getState().exchange?.visible).toBe(true);
    expect(bar()).toBeNull();
  });

  it("ignores a motion transfer", () => {
    startSend();
    act(() =>
      useSerialProgressStore.getState().showMotion({
        id: 99,
        operation: "MotionSend",
        direction: "tx",
        deviceId: 3,
        fileName: "dance.bin",
        unit: "bytes",
        done: 10,
        total: 100,
      }),
    );
    expect(bar()).toBeNull();
  });

  it("ignores a save of the same device that was not sent from here", async () => {
    // Running when 보내기 is pressed (a phone's, over LAN web): ours comes after it.
    exchange({ id: 9 });
    advance(SHOW_AFTER_MS);
    const { answer } = startSend();
    exchange({ id: 9, done: 30 });
    expect(bar()).toBeNull();
    exchange({ id: 9, done: 40, outcome: "ok" });
    expect(bar()).toBeNull();

    exchange({ id: 10, done: 4 });
    expect(bar()).toHaveAttribute("aria-valuenow", "10");
    exchange({ id: 10, done: 4, outcome: "failed" });
    await answer(FAILED);

    // After our answer: somebody else's again.
    exchange({ id: 11, done: 8 });
    expect(useSerialProgressStore.getState().exchange?.visible).toBe(true);
    expect(bar()).toBeNull();
  });

  it("shows nothing for a save that is over before the sidebar would show it", async () => {
    const { dialog, answer } = startSend();
    expect(within(dialog).getByRole("button", { name: "보내는 중…" })).toHaveAttribute("aria-busy", "true");
    exchange();
    advance(SHOW_AFTER_MS - 1);
    exchange({ outcome: "failed" });
    await answer(FAILED);
    advance(SHOW_AFTER_MS);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("파일을 저장하지 못했습니다.");
    expect(bar()).toBeNull();
  });

  it.each(["event first", "answer first"])("says 파일 저장 실패 in red, as long as the sidebar does (%s)", async (order) => {
    const { dialog, answer } = startSend();
    exchange();
    advance(SHOW_AFTER_MS);
    if (order === "answer first") await answer(FAILED);
    exchange({ done: 14, outcome: "failed" });
    if (order === "event first") await answer(FAILED);

    const row = within(dialog).getByTestId("file-save-progress");
    expect(row).toHaveTextContent("파일 저장 실패");
    expect(row).toHaveTextContent("14/40 패킷");
    expect(row).not.toHaveTextContent("%");
    expect(bar()).toHaveAccessibleName("파일 저장 실패 · 장치 3");
    expect(bar()!.querySelector<HTMLElement>("[data-indicator]")!.style.backgroundColor).toBe("var(--tone-fault)");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("파일을 저장하지 못했습니다.");

    advance(FAILED_SHOWN_MS);
    expect(bar()).toBeNull();
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
  });

  it("does not say 완료 when the device answered but the save still failed", async () => {
    const { answer } = startSend();
    exchange();
    advance(SHOW_AFTER_MS);
    exchange({ done: 40, outcome: "ok" });
    await answer(FAILED);
    expect(bar()).toBeNull();
  });

  it("starts over when sent again, without the last failure", async () => {
    const { press, answer } = startSend();
    exchange();
    advance(SHOW_AFTER_MS);
    exchange({ outcome: "failed" });
    await answer(FAILED);
    expect(bar()).not.toBeNull();

    press();
    expect(bar()).toBeNull();
    exchange({ id: 11, done: 10 });
    expect(bar()).toHaveAccessibleName("파일 저장 중 · 장치 3");
    expect(bar()).toHaveAttribute("aria-valuenow", "25");
  });

  it("does not bring the failure back when closed and opened again", async () => {
    const { dialog, answer } = startSend();
    exchange();
    advance(SHOW_AFTER_MS);
    exchange({ outcome: "failed" });
    await answer(FAILED);
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    fireEvent.click(screen.getByRole("button", { name: "장치에 저장" }));
    expect(bar()).toBeNull();
  });

  it("sends once however often the button or Enter is pressed while it runs", () => {
    const { dialog, onSend } = startSend();
    exchange();
    advance(SHOW_AFTER_MS);
    const sending = within(dialog).getByRole("button", { name: "보내는 중…" });
    sending.focus();
    // A browser turns Enter on a focused button into a click.
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(sending, { key: "Enter" });
      fireEvent.click(sending);
    }
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
