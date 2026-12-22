import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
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
    // One labelled row only: `trafficStore.serverOnline` is the same field of the same event.
    expect(screen.getAllByText("오프라인")).toHaveLength(1);
    expect(screen.getByText("연결 상태").nextElementSibling).toHaveTextContent("오프라인");

    act(() => {
      useServerMonitorStore.setState((state) => ({
        status: { ...state.status, isServerOnline: true },
      }));
    });

    expect(screen.getAllByText("온라인")).toHaveLength(1);
    expect(screen.getByText("연결 상태").nextElementSibling).toHaveTextContent("온라인");
  });

  it("puts the serial and server sections on the card surface", async () => {
    renderTab();
    await flushIpc();

    for (const name of ["시리얼", "서버"]) {
      expect(screen.getByRole("heading", { name }).closest("section")).toHaveClass("bg-card", "shadow-surface");
    }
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

  it("colors the serial RX dot active and leaves TX idle (SerialTrafficIndicatorState RX/TX independence)", async () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_TRAFFIC, serialRxActive: true });
    });
    renderTab();
    await flushIpc();

    expect(screen.getByTestId("connection-status-serial-rx").style.backgroundColor).toBe(
      "var(--traffic-rx-active)",
    );
    expect(screen.getByTestId("connection-status-serial-tx").style.backgroundColor).toBe(
      "var(--traffic-idle)",
    );
  });

  it("reuses TX's colour for uplink and RX's for downlink (MainWindow.xaml.cs:320-322)", async () => {
    act(() => {
      useTrafficStore.setState({ ...IDLE_TRAFFIC, serverUplinkActive: true, serverDownlinkActive: true });
    });
    renderTab();
    await flushIpc();

    expect(screen.getByTestId("connection-status-server-uplink").style.backgroundColor).toBe(
      "var(--traffic-tx-active)",
    );
    expect(screen.getByTestId("connection-status-server-downlink").style.backgroundColor).toBe(
      "var(--traffic-rx-active)",
    );
  });

  it("labels the four activity dots by channel (수신/송신), not by active state (P6 color-only status fix)", async () => {
    renderTab();
    await flushIpc();

    expect(screen.getAllByText("수신")).toHaveLength(2);
    expect(screen.getAllByText("송신")).toHaveLength(2);
  });
});
