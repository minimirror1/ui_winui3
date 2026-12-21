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

/** [오브제이름, 넘버, 배치위치, 메모] values of a row. */
function rowValues(row: HTMLElement) {
  return within(row)
    .getAllByRole("textbox")
    .map((input) => (input as HTMLInputElement).value);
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

  it("seeds the draft from the store's list when opened, splitting a rule-following name into its three fields", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name: " Big Bear _01_ Main Hall", note: "메모" }] }) });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    expect(rowValues(rows()[0])).toEqual(["Big Bear", "01", "Main Hall", "메모"]);
    expect(within(rows()[0]).getByLabelText("1행 오브제이름")).toBeInTheDocument();
    expect(within(rows()[0]).getByLabelText("1행 넘버")).toBeInTheDocument();
    expect(within(rows()[0]).getByLabelText("1행 배치위치")).toBeInTheDocument();
    expect(within(rows()[0]).getByTestId("saved-device-name-preview")).toHaveTextContent(
      "저장 이름: Big Bear_01_Main Hall",
    );
    expect(screen.queryByText(/기존 이름/)).not.toBeInTheDocument();
  });

  it.each([
    ["Device 1", ["", "", ""], false],
    ["장치 1", ["", "", ""], false],
    ["", ["", "", ""], false],
    ["Front Door", ["Front Door", "", ""], true],
    ["Bear_01", ["Bear", "01", ""], true],
    ["Bear_01_Hall_B", ["Bear", "01", "Hall B"], true],
    ["Bear__Hall", ["Bear", "", "Hall"], true],
  ])("prefills a legacy name %j as %j (review hint: %s)", (name, fields, hint) => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name, note: null }] }) });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);

    expect(rowValues(rows()[0]).slice(0, 3)).toEqual(fields);
    if (hint) {
      expect(within(rows()[0]).getByText(`기존 이름: ${name} — 나눈 결과를 확인하고 빈 칸을 채워 주십시오.`)).toBeInTheDocument();
    } else {
      expect(within(rows()[0]).queryByText(/기존 이름/)).not.toBeInTheDocument();
    }
  });

  it("opening a legacy list and closing it does not ask to discard changes", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name: "Front Door", note: null }] }) });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("strips _ from typed or pasted field text and keeps spaces", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));

    const objet = within(rows()[0]).getByLabelText("1행 오브제이름");
    fireEvent.change(objet, { target: { value: "Big_Bear 2" } });

    expect(objet).toHaveValue("BigBear 2");
    expect(screen.getByText(/각 칸에 입력한 _는 지웁니다/)).toBeInTheDocument();
  });

  it("blocks 저장 while any name field is empty, flags the empty fields and says which rows", async () => {
    useSavedDevicesStore.setState({
      list: list({
        devices: [
          { id: 1, name: "Bear_01_Hall", note: null },
          { id: 2, name: "Deer_02", note: null },
        ],
      }),
    });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(useSavedDevicesStore.getState().saveEdited).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2행에 빈 칸이 있습니다. 오브제이름, 넘버, 배치위치를 모두 입력해 주십시오.",
    );
    const location = within(rows()[1]).getByLabelText("2행 배치위치");
    expect(location).toHaveAttribute("aria-invalid", "true");
    expect(within(rows()[1]).getByLabelText("2행 넘버")).not.toHaveAttribute("aria-invalid");

    // A field holding only spaces is still empty.
    fireEvent.change(location, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(useSavedDevicesStore.getState().saveEdited).not.toHaveBeenCalled();

    fireEvent.change(location, { target: { value: " Gate " } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(useSavedDevicesStore.getState().saveEdited).toHaveBeenCalledWith([
      { id: 1, name: "Bear_01_Hall", note: null },
      { id: 2, name: "Deer_02_Gate", note: null },
    ]);
  });

  it("a new row starts with three empty fields", () => {
    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "행 추가" }));

    expect(rowValues(rows()[0])).toEqual(["", "", "", ""]);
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
    expect(rowValues(rows()[0])).toEqual(["New Name", "", "", "유지됨"]);
    expect(within(rows()[0]).getByText(/기존 이름: New Name/)).toBeInTheDocument();
    expect(rowValues(rows()[1])).toEqual(["", "", "", ""]);
  });

  it("검색 결과로 채우기 splits a rule-following live name into the three fields", () => {
    useDeviceStore.setState({ devices: { 3: device({ id: 3, name: "Bear_03_Hall" }) }, order: [3] });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "검색 결과로 채우기" }));

    expect(rowValues(rows()[0])).toEqual(["Bear", "03", "Hall", ""]);
  });

  it("검색 결과로 채우기 leaves the name fields empty for an unnamed device", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [] }) });
    useDeviceStore.setState({
      devices: { 2: device({ id: 2, name: "" }) },
      order: [2],
    });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "검색 결과로 채우기" }));

    expect(rowValues(rows()[0])).toEqual(["", "", "", ""]);
  });

  it("저장 calls saveEdited with the joined draft rows and closes the dialog", async () => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name: "Bear_01_Hall", note: "메모" }] }) });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    await fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(useSavedDevicesStore.getState().saveEdited).toHaveBeenCalledWith([
      { id: 1, name: "Bear_01_Hall", note: "메모" },
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows an example placeholder in each name field", () => {
    useSavedDevicesStore.setState({ list: list() });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    const [objet, number, location] = within(rows()[0]).getAllByRole("textbox");

    expect(objet).toHaveAttribute("placeholder", "예: 곰");
    expect(number).toHaveAttribute("placeholder", "예: 01");
    expect(location).toHaveAttribute("placeholder", "예: 입구");
  });

  it("editing a name field and typing it back does not count as an unsaved change", () => {
    useSavedDevicesStore.setState({ list: list({ devices: [{ id: 1, name: "Bear_01_Hall", note: null }] }) });
    const onOpenChange = vi.fn();

    render(<SavedDevicesEditor open onOpenChange={onOpenChange} />);
    const number = within(rows()[0]).getByLabelText("1행 넘버");
    fireEvent.change(number, { target: { value: "02" } });
    fireEvent.change(number, { target: { value: "01" } });
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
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
          { id: 1, name: "A_1_x", note: null },
          { id: 2, name: "B_2_y", note: "middle" },
          { id: 3, name: "C_3_z", note: null },
        ],
      }),
    });

    render(<SavedDevicesEditor open onOpenChange={() => {}} />);
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "삭제" }));
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("2행을 삭제했습니다");

    fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));

    const names = rows().map((row) => rowValues(row)[0]);
    expect(names).toEqual(["A", "B", "C"]);
    expect(rowValues(rows()[1])).toEqual(["B", "2", "y", "middle"]);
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
