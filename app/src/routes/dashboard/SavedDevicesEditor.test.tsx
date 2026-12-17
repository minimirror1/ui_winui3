import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SavedDevicesEditor } from "./SavedDevicesEditor";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";
import { makeDevice as device } from "@/test/fixtures";

function list(overrides: Partial<SavedDeviceListDto> = {}): SavedDeviceListDto {
  return {
    version: 1,
    savedAt: "2026-10-09T03:12:45Z",
    devices: [{ id: 1, name: "Device 1", note: "메모" }],
    ...overrides,
  };
}

function rows() {
  return screen.queryAllByTestId("saved-device-row");
}

describe("SavedDevicesEditor", () => {
  beforeEach(() => {
    useSavedDevicesStore.setState({
      ...savedDevicesInitialState,
      saveEdited: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue({ ok: true }),
    });
    useDeviceStore.setState({ devices: {}, order: [] });
  });

  it("seeds the draft from the store's list when opened", () => {
    useSavedDevicesStore.setState({ list: list() });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    const inputs = within(rows()[0]).getAllByRole("textbox");
    expect(inputs[0]).toHaveValue("Device 1");
    expect(inputs[1]).toHaveValue("메모");
  });

  it("adds a row via 행 추가 and removes it via 삭제", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    expect(rows()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    expect(rows()).toHaveLength(1);

    fireEvent.click(within(rows()[0]).getByRole("button", { name: "삭제" }));
    expect(rows()).toHaveLength(0);
  });

  it("disables 저장 and shows the duplicate-id message for duplicate ids", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    const idInputs = rows().map((row) => within(row).getByRole("spinbutton"));
    fireEvent.change(idInputs[0], { target: { value: "5" } });
    fireEvent.change(idInputs[1], { target: { value: "5" } });

    expect(screen.getByText(/중복된 ID가 있습니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("shows the id-range message for an out-of-range id", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    const idInput = within(rows()[0]).getByRole("spinbutton");
    fireEvent.change(idInput, { target: { value: "256" } });

    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주십시오.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("rejects the broadcast id 255", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    const idInput = within(rows()[0]).getByRole("spinbutton");
    fireEvent.change(idInput, { target: { value: "255" } });

    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주십시오.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("검색 결과로 채우기 fills ids/names from the grid, keeping notes for matching ids", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name: "Old", note: "유지됨" }] }) });
    useDeviceStore.setState({
      devices: { 1: device({ id: 1, name: "New Name" }), 2: device({ id: 2, name: "Device 2" }) },
      order: [1, 2],
    });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "검색 결과로 채우기" }));

    expect(rows()).toHaveLength(2);
    const row1 = within(rows()[0]).getAllByRole("textbox");
    expect(row1[0]).toHaveValue("New Name");
    expect(row1[1]).toHaveValue("유지됨");
    const row2 = within(rows()[1]).getAllByRole("textbox");
    expect(row2[0]).toHaveValue("Device 2");
    expect(row2[1]).toHaveValue("");
  });

  it("검색 결과로 채우기 falls back to the translated default name for an unnamed device", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [] }) });
    useDeviceStore.setState({
      devices: { 2: device({ id: 2, name: "" }) },
      order: [2],
    });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "검색 결과로 채우기" }));

    const row = within(rows()[0]).getAllByRole("textbox");
    expect(row[0]).toHaveValue("장치 2");
  });

  it("저장 calls saveEdited with the draft rows and closes the dialog", async () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    await fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(useSavedDevicesStore.getState().saveEdited).toHaveBeenCalledWith([
      { id: 1, name: "Device 1", note: "메모" },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the localized default-name placeholder once the name is cleared", () => {
    useSavedDevicesStore.setState({ list: list() });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    const nameInput = within(rows()[0]).getAllByRole("textbox")[0];
    fireEvent.change(nameInput, { target: { value: "" } });

    expect(nameInput).toHaveAttribute("placeholder", "장치 1");
  });

  it("닫기 closes immediately when there are no unsaved changes", () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("닫기 with unsaved edits shows a discard confirm instead of closing", () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("저장하지 않은 변경 사항이 있습니다")).toBeInTheDocument();
  });

  it("pressing Esc with unsaved edits shows the discard confirm instead of closing", () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    fireEvent.keyDown(document, { key: "Escape" });

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("저장하지 않은 변경 사항이 있습니다")).toBeInTheDocument();
  });

  it("계속 편집 returns to the editor without closing or discarding the draft", () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: "계속 편집" }));

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
  });

  it("버리기 discards the draft and closes the dialog", () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    fireEvent.click(screen.getByRole("button", { name: "버리기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("저장 목록 모두 지우기 clears on a single click and closes the editor", async () => {
    useSavedDevicesStore.setState({ list: list() });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "저장 목록 모두 지우기" }));

    expect(useSavedDevicesStore.getState().clear).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("stays open with the draft intact when clear() fails", async () => {
    useSavedDevicesStore.setState({ list: list(), clear: vi.fn().mockResolvedValue({ ok: false }) });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "저장 목록 모두 지우기" }));

    await waitFor(() => expect(useSavedDevicesStore.getState().clear).toHaveBeenCalledTimes(1));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(1);
  });

  it("삭제 on a row offers 되돌리기, which puts the row back at the same index", () => {
    useSavedDevicesStore.setState({
      list: list({
        devices: [
          { id: 1, name: "A", note: null },
          { id: 2, name: "B", note: "middle" },
          { id: 3, name: "C", note: null },
        ],
      }),
    });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "삭제" }));
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("2행을 삭제했습니다");

    fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));

    const names = rows().map((row) => (within(row).getAllByRole("textbox")[0] as HTMLInputElement).value);
    expect(names).toEqual(["A", "B", "C"]);
    expect(within(rows()[1]).getAllByRole("textbox")[1]).toHaveValue("middle");
    expect(screen.queryByRole("button", { name: "되돌리기" })).not.toBeInTheDocument();
  });

  it("the row 되돌리기 goes away after the next edit", () => {
    useSavedDevicesStore.setState({ list: list() });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "삭제" }));
    expect(screen.getByRole("button", { name: "되돌리기" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));

    expect(screen.queryByRole("button", { name: "되돌리기" })).not.toBeInTheDocument();
  });
});
