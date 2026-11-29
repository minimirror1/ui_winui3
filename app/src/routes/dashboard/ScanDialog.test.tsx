import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ScanDialog } from "./ScanDialog";
import { SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY } from "./scanDialogPrefs";
import { deviceScan } from "@/ipc/device";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useToastStore } from "@/stores/toastStore";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: vi.fn(),
}));

const mockDeviceScan = vi.mocked(deviceScan);
const mockWriteText = vi.mocked(writeText);

/** Flushes the rejected `getAppSettings` call and the whole `handleStart` -> `scan()` await chain. */
function flush() {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("ScanDialog", () => {
  beforeEach(() => {
    localStorage.clear();
    mockDeviceScan.mockReset();
    mockWriteText.mockReset().mockResolvedValue(undefined);
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanProgress: null,
      scanLog: [],
      lastScan: null,
    });
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useToastStore.setState({ toasts: [] });
  });

  it("renders the range inputs and a checkbox checked by default", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
    expect(screen.getByLabelText("종료 ID")).toHaveValue(10);
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("shows the percent text computed from scanProgress", async () => {
    useDeviceStore.setState({ scanProgress: { scanned: 3, total: 10, progress: 30 } });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.getByTestId("scan-percent")).toHaveTextContent("30% (3/10)");
  });

  it("renders log lines from the store", async () => {
    useDeviceStore.setState({
      scanLog: [{ at: Date.now(), id: 3, phase: "probing", message: "", elapsedMs: 0 }],
    });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.getByRole("log")).toHaveTextContent("ID 3 조회 중…");
  });

  it("auto-closes once a successful scan started from this dialog completes, when checked", async () => {
    mockDeviceScan.mockResolvedValue([]);
    const onOpenChange = vi.fn();

    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not close again when reopened after an auto-close", async () => {
    mockDeviceScan.mockResolvedValue([]);
    const onOpenChange = vi.fn();

    const { rerender } = render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();
    expect(onOpenChange).toHaveBeenCalledTimes(1);

    rerender(<ScanDialog open={false} onOpenChange={onOpenChange} />);
    rerender(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    expect(onOpenChange).toHaveBeenCalledTimes(1);
  });

  it("stays open on a successful completion when unchecked", async () => {
    mockDeviceScan.mockResolvedValue([]);
    const onOpenChange = vi.fn();

    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("stays open when the scan fails", async () => {
    mockDeviceScan.mockRejectedValue(new Error("serial timeout"));
    const onOpenChange = vi.fn();

    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(useDeviceStore.getState().lastScan?.failed).toBe(true);
  });

  it("persists the checkbox state to localStorage", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.click(screen.getByRole("checkbox"));

    expect(localStorage.getItem(SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY)).toBe("false");
  });

  it("로그 복사 copies the formatted log and toasts ScanDialog_LogCopied", async () => {
    useDeviceStore.setState({
      scanLog: [{ at: Date.now(), id: 3, phase: "probing", message: "", elapsedMs: 0 }],
    });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "로그 복사" }));
    await flush();

    expect(mockWriteText).toHaveBeenCalledTimes(1);
    expect(mockWriteText.mock.calls[0][0]).toContain("ID 3 조회 중…");
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "로그를 복사했습니다" }),
    ]);
  });

  it("hides 저장 목록 범위로 when there is no saved list", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.queryByRole("button", { name: "저장 목록 범위로" })).not.toBeInTheDocument();
  });

  it("저장 목록 범위로 sets the start/end id from the saved list's min/max", async () => {
    useSavedDevicesStore.setState({
      list: {
        version: 1,
        savedAt: "2026-10-09T03:12:45Z",
        devices: [
          { id: 5, name: "A", note: null },
          { id: 20, name: "B", note: null },
        ],
      },
    });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "저장 목록 범위로" }));

    expect(screen.getByLabelText("시작 ID")).toHaveValue(5);
    expect(screen.getByLabelText("종료 ID")).toHaveValue(20);
  });

  it("shows the id-range message and disables 검색 시작 for an out-of-range id", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "0" } });

    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주세요.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();
  });

  // q10-c3-5: 255 is the broadcast address — a scan ending there would ping every device at once.
  it("rejects 255 as an end id but accepts 254", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    const endInput = screen.getByLabelText("종료 ID");
    expect(endInput).toHaveAttribute("min", "1");
    expect(endInput).toHaveAttribute("max", "254");

    fireEvent.change(endInput, { target: { value: "255" } });
    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주세요.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();

    fireEvent.change(endInput, { target: { value: "254" } });
    expect(screen.queryByText("장치 번호는 1~254 사이로 입력해 주세요.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeEnabled();
  });

  it("shows the range-order message and disables 검색 시작 when start > end", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("종료 ID"), { target: { value: "1" } });

    expect(screen.getByText("시작 ID는 끝 ID보다 클 수 없습니다")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();
  });

  it("allows an empty start field instead of forcing it to 0", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "" } });

    expect(screen.getByLabelText("시작 ID")).toHaveValue(null);
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();
  });

  it("strips a leading zero left over from an emptied/0 field instead of producing '01'", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "01" } });

    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
  });

  it("does not auto-close when 완료 시 닫기 is checked after the scan already finished", async () => {
    mockDeviceScan.mockResolvedValue([]);
    const onOpenChange = vi.fn();

    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    // Unchecked during the scan, so its completion must not auto-close.
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();
    expect(onOpenChange).not.toHaveBeenCalled();

    // Checking it afterwards must not retroactively close on that same, already-consumed completion.
    fireEvent.click(screen.getByRole("checkbox"));
    await flush();

    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
