import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { connectionTestInitialState, useConnectionTestStore } from "@/stores/connectionTestStore";
import { useServerMonitorStore } from "@/stores/serverMonitorStore";
import { useTrafficStore } from "@/stores/trafficStore";
import { ConnectionStatusTab } from "./ConnectionStatusTab";

function renderTab() {
  return render(
    <MemoryRouter>
      <ConnectionStatusTab />
    </MemoryRouter>,
  );
}

/** Flushes the rejected IPC promises fired on mount outside a Tauri webview. */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const IDLE_TRAFFIC = {
  serialRxActive: false,
  serialTxActive: false,
  serverOnline: false,
  serverUplinkActive: false,
  serverDownlinkActive: false,
};

describe("ConnectionStatusTab", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useTrafficStore.setState(IDLE_TRAFFIC);
    useServerMonitorStore.getState().reset();
    useConnectionTestStore.setState(connectionTestInitialState);
  });

  afterEach(() => {
    useConnectionStore.setState(connectionInitialState);
    useTrafficStore.setState(IDLE_TRAFFIC);
    useServerMonitorStore.getState().reset();
    useConnectionTestStore.setState(connectionTestInitialState);
  });

  it("shows the serial status as disconnected text when nothing is connected", async () => {
    renderTab();
    await flushIpc();

    expect(screen.getByText("연결 끊김")).toBeInTheDocument();
  });

  it("shows the serial port and baud rate when connected", async () => {
    act(() => {
      useConnectionStore.setState({
        status: { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false },
      });
    });
    renderTab();
    await flushIpc();

    expect(screen.getByText("연결됨 — COM3 · 115200")).toBeInTheDocument();
  });

  it("shows the server status as 오프라인/온라인 text, not colour alone", async () => {
    renderTab();
    await flushIpc();
    // Both the status panel (serverMonitorStore) and the online/offline line (trafficStore) read
    // from the same `backend://traffic-changed` event in production, so they agree here too.
    expect(screen.getAllByText("오프라인")).toHaveLength(2);

    act(() => {
      useTrafficStore.setState({ ...IDLE_TRAFFIC, serverOnline: true });
      useServerMonitorStore.setState((state) => ({
        status: { ...state.status, isServerOnline: true },
      }));
    });

    expect(screen.getAllByText("온라인")).toHaveLength(2);
  });

  it("renders the time-sync card", async () => {
    renderTab();
    await flushIpc();

    expect(screen.getByText("시간 동기화 상태")).toBeInTheDocument();
  });

  it("renders exactly one 연결 테스트 button", async () => {
    renderTab();
    await flushIpc();

    expect(screen.getAllByRole("button", { name: "연결 테스트" })).toHaveLength(1);
  });
});
