import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DeviceDetailPage } from "./DeviceDetailPage";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";

/** Flushes the rejected `devicePing`/`deviceGetMotors` IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("DeviceDetailPage", () => {
  afterEach(() => {
    useDeviceDetailStore.getState().reset();
  });

  it("opens on the Overview tab with the motion control and file info cards, and no motor card", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByRole("tab", { name: "재생" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("모션 제어")).toBeInTheDocument();
    expect(screen.getByText("파일 정보")).toBeInTheDocument();
    expect(screen.queryByText("모터")).not.toBeInTheDocument();
  });

  it("switches to the 파일 관리 tab and stops showing the Overview cards", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "파일 관리" }));

    expect(screen.getByRole("tab", { name: "파일 관리" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
    expect(screen.getByText("장치에서 받기")).toBeInTheDocument();
    expect(screen.queryByText("선택된 파일 없음")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "장치 파일 (고급)" }));

    expect(screen.getByText("선택된 파일 없음")).toBeInTheDocument();
  });

  it("재생 tab's 파일 바꾸기 switches to 파일 관리", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "파일 바꾸기" }));

    expect(screen.getByRole("tab", { name: "파일 관리" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("점검 tab shows the motor grid and none of the Overview cards", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "점검" }));

    expect(screen.getByRole("tab", { name: "점검" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("모터")).toBeInTheDocument();
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
  });

  it("switches to the Power tab, which opens with the relay locked", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("tab", { name: "전원" }));

    expect(screen.getByRole("heading", { name: /전원 릴레이/ })).toBeInTheDocument();
    expect(screen.getByText("● 안전 잠금")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "전원 인가 (ON)" })).toBeDisabled();
    expect(screen.queryByText("모션 제어")).not.toBeInTheDocument();
  });

  it("shows the load error when the device cannot be reached (no Tauri backend)", async () => {
    render(
      <MemoryRouter>
        <DeviceDetailPage deviceId={3} />
      </MemoryRouter>,
    );
    await flushIpc();

    const alert = screen.getByRole("alert");
    expect(alert).toBeInTheDocument();
    expect(alert.className).toMatch(/text-\[var\(--conn-critical\)\]/);
    expect(alert.className).not.toMatch(/text-red-500/);
  });
});
