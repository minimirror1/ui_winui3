import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { save } from "@tauri-apps/plugin-dialog";
import { deviceComplianceCancel, deviceComplianceRun } from "@/ipc/compliance";
import { trafficExportLog } from "@/ipc/diagnostics";
import { complianceInitialState, useComplianceStore } from "@/stores/complianceStore";
import { deferred } from "@/test/fixtures";
import type { ComplianceReportDto } from "@/ipc/ComplianceReportDto";
import { ComplianceSection } from "./ComplianceSection";
import { complianceReport } from "./fixtures";

vi.mock("@/ipc/compliance", () => ({ deviceComplianceRun: vi.fn(), deviceComplianceCancel: vi.fn() }));
vi.mock("@/ipc/diagnostics", () => ({ trafficExportLog: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

const runMock = vi.mocked(deviceComplianceRun);

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("ComplianceSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(deviceComplianceCancel).mockResolvedValue(true);
  });
  afterEach(() => {
    act(() => useComplianceStore.setState(complianceInitialState));
  });

  it("runs without the write test unless it is ticked", async () => {
    runMock.mockResolvedValue(complianceReport());
    render(<ComplianceSection deviceId={3} />);
    const writeSwitch = screen.getByRole("switch", { name: "쓰기 후 복원 검사" });
    expect(writeSwitch).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "검사 시작" }));
    await flush();
    expect(runMock).toHaveBeenLastCalledWith(3, false);

    fireEvent.click(writeSwitch);
    fireEvent.click(screen.getByRole("button", { name: "검사 시작" }));
    await flush();
    expect(runMock).toHaveBeenLastCalledWith(3, true);
  });

  it("shows progress and a cancel button while running", async () => {
    const run = deferred<ComplianceReportDto>();
    runMock.mockReturnValue(run.promise);
    render(<ComplianceSection deviceId={3} />);
    fireEvent.click(screen.getByRole("button", { name: "검사 시작" }));

    expect(screen.getByRole("button", { name: "검사 시작" })).toBeDisabled();
    act(() =>
      useComplianceStore
        .getState()
        .applyProgress({ deviceId: 3, done: 7, total: 21, opcode: 16, command: "GetMotors" }),
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");
    expect(screen.getByText("0x10 GetMotors 검사 중 (7/21)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "검사 취소" }));
    expect(deviceComplianceCancel).toHaveBeenCalledTimes(1);

    await act(async () => run.resolve({ ...complianceReport(), cancelled: true }));
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByText(/취소하기 전까지의 결과입니다/)).toBeInTheDocument();
  });

  it("labels a virtual device's report, lists a row per command and unfolds its evidence", () => {
    act(() => useComplianceStore.setState({ report: complianceReport() }));
    render(<ComplianceSection deviceId={3} />);

    expect(screen.getByRole("note")).toHaveTextContent("펌웨어를 검사한 것이 아닙니다");
    const table = screen.getByRole("table", { name: "구현도 검사 결과" });
    const row = within(table).getByRole("rowheader", { name: "0x10 GetMotors" }).closest("tr")!;
    expect(row).toHaveTextContent("모의(Mock) 의심");
    expect(row).toHaveTextContent("높음");
    expect(row).not.toHaveTextContent("TX 00 03 10 00 00");

    fireEvent.click(within(row).getByRole("button", { name: "근거 보기" }));
    expect(row).toHaveTextContent("모터 3개.");
    expect(row).toHaveTextContent("TX 00 03 10 00 00");
  });

  it("does not show another device's report", () => {
    act(() => useComplianceStore.setState({ report: complianceReport() }));
    render(<ComplianceSection deviceId={4} />);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("saves the CSV to the picked path and writes nothing when the picker is closed", async () => {
    act(() => useComplianceStore.setState({ report: complianceReport() }));
    render(<ComplianceSection deviceId={3} />);

    vi.mocked(save).mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: "JSON으로 저장" }));
    await flush();
    expect(trafficExportLog).not.toHaveBeenCalled();

    vi.mocked(save).mockResolvedValueOnce("C:\\out.csv");
    fireEvent.click(screen.getByRole("button", { name: "CSV로 저장" }));
    await flush();
    expect(trafficExportLog).toHaveBeenCalledWith("C:\\out.csv", expect.stringMatching(/^\uFEFFtested_at,/));
  });
});
