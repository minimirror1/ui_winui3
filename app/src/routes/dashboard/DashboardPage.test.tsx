import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DashboardRoute from "./DashboardPage";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";

/** Flushes the rejected `getAppSettings`/`listen`/`device_scan` IPC calls (no Tauri backend in tests). */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("DashboardPage", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useDeviceStore.setState({
      devices: {},
      order: [],
      lastSeenAt: {},
      isScanning: false,
      scanProgress: null,
    });
  });

  it("seeds the start/end id inputs to 1 and 10 when settings are unavailable", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByLabelText("시작 ID")).toHaveValue(1);
    expect(screen.getByLabelText("종료 ID")).toHaveValue(10);
  });

  it("shows the not-connected empty state with a connect CTA when disconnected and no devices", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("연결 후 장치를 검색하세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결" })).toBeInTheDocument();
    expect(screen.queryByText("검색 범위를 지정해 장치를 찾으세요")).not.toBeInTheDocument();
  });

  it("shows the scan CTA copy when connected with zero devices", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("검색 범위를 지정해 장치를 찾으세요")).toBeInTheDocument();
    expect(screen.queryByText("연결 후 장치를 검색하세요")).not.toBeInTheDocument();
  });

  it("shows scan-progress skeleton cards and no empty-state copy while scanning", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });
    useDeviceStore.setState({ isScanning: true, scanProgress: { scanned: 0, total: 3, progress: 0 } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getAllByTestId("device-card-skeleton")).toHaveLength(3);
    expect(screen.queryByText("검색 범위를 지정해 장치를 찾으세요")).not.toBeInTheDocument();
    expect(screen.queryByText("연결 후 장치를 검색하세요")).not.toBeInTheDocument();
  });

  it("starts a scan from the inline '장치 검색' button without throwing when device_scan rejects", async () => {
    useConnectionStore.setState({ status: { ...connectionInitialState.status, connected: true } });

    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "장치 검색" }));
    await flushIpc();

    expect(useDeviceStore.getState().isScanning).toBe(false);
  });
});
