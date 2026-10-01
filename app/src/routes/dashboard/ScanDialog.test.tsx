import { describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { ScanDialog } from "./ScanDialog";

/** Flushes the rejected `getAppSettings`/`listen` IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("ScanDialog", () => {
  it("renders nothing when closed", () => {
    render(<ScanDialog open={false} onOpenChange={() => {}} />);
    expect(screen.queryByText("장치 검색")).not.toBeInTheDocument();
  });

  it("seeds start/end id with the component defaults (1–10) when settings are unavailable", async () => {
    render(<ScanDialog open onOpenChange={() => {}} />);
    await flushIpc();

    expect(screen.getByText("장치 검색")).toBeInTheDocument();
    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
    expect(screen.getByLabelText("종료 ID")).toHaveValue(10);
    expect(screen.getByRole("button", { name: "검색 시작" })).toBeEnabled();
  });

  it("calls onOpenChange(false) when the close button is clicked", async () => {
    const onOpenChange = vi.fn();
    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes once the scan finishes, even when device_scan rejects (no Tauri backend)", async () => {
    const onOpenChange = vi.fn();
    render(<ScanDialog open onOpenChange={onOpenChange} />);
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "검색 시작" }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
