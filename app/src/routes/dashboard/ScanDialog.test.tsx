import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { ScanDialog } from "./ScanDialog";
import { Toaster } from "@/components/Toaster";
import { SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY } from "./scanDialogPrefs";
import { deviceScan, deviceScanCancel } from "@/ipc/device";
import type { DeviceScanResultDto } from "@/ipc/DeviceScanResultDto";
import { useDeviceStore } from "@/stores/deviceStore";
import { savedDevicesInitialState, useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { useToastStore } from "@/stores/toastStore";
import { useHelpStore } from "@/stores/helpStore";
import { localizeRawErrorMessage } from "@/ipc/invoke";
import ko from "@/i18n/ko.json";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
  deviceScanCancel: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: vi.fn(),
}));

const mockDeviceScan = vi.mocked(deviceScan);
const mockDeviceScanCancel = vi.mocked(deviceScanCancel);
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
    mockDeviceScanCancel.mockReset().mockResolvedValue(true);
    mockWriteText.mockReset().mockResolvedValue(undefined);
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanProgress: null,
      scanLog: [],
      lastScan: null,
      scanCancelRequested: false,
    });
    useSavedDevicesStore.setState(savedDevicesInitialState);
    useToastStore.setState({ toasts: [] });
  });

  it("renders the range inputs and a checkbox checked by default", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
    expect(screen.getByLabelText("끝 ID")).toHaveValue(10);
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("shows the percent text computed from scanProgress", async () => {
    useDeviceStore.setState({ scanProgress: { scanned: 3, total: 10, progress: 30 } });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    // On the shared Progress caption: visible above the bar and the bar's accessible name, one percent only.
    const bar = screen.getByRole("progressbar", { name: "30% (3/10)" });
    expect(bar).toHaveAttribute("aria-valuenow", "30");
    expect(screen.getAllByText(/30%/)).toHaveLength(1);
  });

  it("while scanning, the primary action shows a spinner + 검색하는 중… and is disabled with aria-busy (t19-c16b)", async () => {
    useDeviceStore.setState({ isScanning: true, scanProgress: null });

    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    expect(screen.queryByRole("button", { name: "검색 시작" })).not.toBeInTheDocument();
    const busy = screen.getByRole("button", { name: "검색하는 중…" });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy.querySelector("[data-pending-spinner]")).not.toBeNull();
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
    mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false });
    const onOpenChange = vi.fn();

    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await flush();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not close again when reopened after an auto-close", async () => {
    mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false });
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
    mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false });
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
    expect(screen.getByLabelText("끝 ID")).toHaveValue(20);
  });

  it("shows the id-range message and disables 검색 시작 for an out-of-range id", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "0" } });

    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주십시오.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();
  });

  // q10-c3-5: 255 is the broadcast address — a scan ending there would ping every device at once.
  it("rejects 255 as an end id but accepts 254", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    const endInput = screen.getByLabelText("끝 ID");
    expect(endInput).toHaveAttribute("min", "1");
    expect(endInput).toHaveAttribute("max", "254");

    fireEvent.change(endInput, { target: { value: "255" } });
    expect(screen.getByText("장치 번호는 1~254 사이로 입력해 주십시오.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeDisabled();

    fireEvent.change(endInput, { target: { value: "254" } });
    expect(screen.queryByText("장치 번호는 1~254 사이로 입력해 주십시오.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeEnabled();
  });

  it("shows the range-order message and disables 검색 시작 when start > end", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.change(screen.getByLabelText("시작 ID"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("끝 ID"), { target: { value: "1" } });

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
    mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false });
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

  describe("cancel", () => {
    /** A `device_scan` that stays pending until `finish` is called. */
    function pendingScan() {
      let finish: (result: DeviceScanResultDto) => void = () => {};
      mockDeviceScan.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      return (result: DeviceScanResultDto) => finish(result);
    }

    it("shows 검색 취소 only while scanning; clicking it cancels once and shows 취소하는 중…", async () => {
      const finish = pendingScan();
      render(<ScanDialog open onOpenChange={() => {}} />);
      await flush();
      expect(screen.queryByRole("button", { name: "검색 취소" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
      await flush();
      fireEvent.click(screen.getByRole("button", { name: "검색 취소" }));
      await flush();

      expect(mockDeviceScanCancel).toHaveBeenCalledTimes(1);
      const cancelling = screen.getByRole("button", { name: "취소하는 중…" });
      expect(cancelling).toBeDisabled();

      finish({ devices: [], cancelled: true });
      await flush();

      expect(screen.queryByRole("button", { name: /검색 취소|취소하는 중/ })).not.toBeInTheDocument();
      expect(screen.getByRole("log")).toHaveTextContent("검색 취소: 지금까지 0대 발견");
    });

    it("a cancelled scan does not auto-close the dialog, even with 완료 시 닫기 checked", async () => {
      const finish = pendingScan();
      const onOpenChange = vi.fn();
      render(<ScanDialog open onOpenChange={onOpenChange} />);
      await flush();

      fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
      await flush();
      fireEvent.click(screen.getByRole("button", { name: "검색 취소" }));
      finish({ devices: [], cancelled: true });
      await flush();

      expect(screen.getByRole("checkbox")).toBeChecked();
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it("closing the dialog mid-scan cancels a scan it started", async () => {
      const finish = pendingScan();
      const onOpenChange = vi.fn();
      render(<ScanDialog open onOpenChange={onOpenChange} />);
      await flush();

      fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
      await flush();
      fireEvent.click(screen.getByRole("button", { name: "닫기" }));
      await flush();

      expect(mockDeviceScanCancel).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);

      finish({ devices: [], cancelled: true });
      await flush();
    });

    it("closing the dialog while a boot scan runs does not cancel it", async () => {
      const finish = pendingScan();
      const onOpenChange = vi.fn();
      const boot = useDeviceStore.getState().scan(1, 10, "boot");
      render(<ScanDialog open onOpenChange={onOpenChange} />);
      await flush();

      fireEvent.click(screen.getByRole("button", { name: "닫기" }));
      await flush();

      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(mockDeviceScanCancel).not.toHaveBeenCalled();

      finish({ devices: [], cancelled: false });
      await act(async () => {
        await boot;
      });
    });

    it("closing after the scan finished does not call cancel", async () => {
      mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false });
      const onOpenChange = vi.fn();
      render(<ScanDialog open onOpenChange={onOpenChange} />);
      await flush();

      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
      await flush();
      fireEvent.click(screen.getByRole("button", { name: "닫기" }));

      expect(mockDeviceScanCancel).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  // t19-c19b: an error raised by Start shows inside the dialog, announced once (the strip toast is silent).
  it("shows a Start failure as an inline alert while open, and keeps the strip toast silent", async () => {
    mockDeviceScan.mockImplementation(async () => {
      // What `ipc/invoke.ts` does on a failed command: toast, then rethrow.
      useToastStore.getState().show("포트를 열 수 없습니다", { variant: "error", detail: "raw port error" });
      throw new Error("raw port error");
    });
    render(
      <>
        <ScanDialog open onOpenChange={() => {}} />
        <Toaster />
      </>,
    );
    await flush();

    fireEvent.click(screen.getByRole("button", { name: /검색 시작/ }));
    await flush();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("포트를 열 수 없습니다");
    expect(alerts[0].closest("[data-dialog-body]")).not.toBeNull();
    // The toast is still listed in the strip (for after the dialog closes) but not as a live region.
    expect(useToastStore.getState().toasts).toMatchObject([{ variant: "error", silent: true }]);
    expect(document.querySelector("[data-toaster] [data-silent]")).toHaveTextContent("포트를 열 수 없습니다");

    // Dismissible; a retry clears it first and a repeat failure shows it again (even though the toast dedupes).
    fireEvent.click(screen.getByRole("button", { name: "오류 닫기" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /검색 시작/ }));
    await flush();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("does not capture errors raised after the Start action settles", async () => {
    mockDeviceScan.mockResolvedValue({ devices: [], cancelled: false } satisfies DeviceScanResultDto);
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /검색 시작/ }));
    await flush();

    act(() => {
      useToastStore.getState().show("unrelated", { variant: "error" });
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useToastStore.getState().toasts[0].silent).toBeUndefined();
  });

  // t19-c20b: scan never opens a port — it fails "not connected" or with a read/write error on the open port.
  it.each([
    ["Not connected to a serial port", "BackendError_NotConnected", "시리얼-연결-끊김"],
    ["serial read failed: The device does not recognize the command. (os error 22)", "BackendError_LinkLost", "시리얼-연결-끊김"],
    ["serial write failed: Broken pipe (os error 32)", "BackendError_LinkLost", "시리얼-연결-끊김"],
  ] as const)("Start failure %j → %s inline with a link to %s", async (raw, key, anchor) => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    mockDeviceScan.mockImplementation(async () => {
      // What `ipc/invoke.ts` does on a failed command: friendly toast with the raw text as detail, then rethrow.
      useToastStore.getState().show(localizeRawErrorMessage(raw), { variant: "error", detail: raw });
      throw new Error(raw);
    });
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flush();

    fireEvent.click(screen.getByRole("button", { name: /검색 시작/ }));
    await flush();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(ko[key]);
    // The scan log's own "failed" link stays hidden while the alert (with its link) is shown.
    expect(screen.getAllByRole("button", { name: "오류 해결 보기" })).toHaveLength(1);
    fireEvent.click(within(alert).getByRole("button", { name: "오류 해결 보기" }));
    expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor });
  });
});
