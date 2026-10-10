import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialStatus } from "@/ipc/serial";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { openConnectionPanel } from "@/shell/connectionPanel";
import { ConnectionSection } from "./ConnectionSection";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

vi.mock("@/shell/connectionPanel", () => ({
  openConnectionPanel: vi.fn(),
}));

const listPortsMock = vi.mocked(listSerialPorts);
const statusMock = vi.mocked(serialStatus);
const openConnectionPanelMock = vi.mocked(openConnectionPanel);

describe("Settings — Connection section", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    listPortsMock.mockReset().mockResolvedValue([]);
    statusMock.mockReset().mockResolvedValue({
      connected: false,
      port: null,
      baudRate: null,
      virtualMode: false,
    });
    openConnectionPanelMock.mockReset();
  });

  it("keeps baud rate and last-port auto-connect, and links to the connection panel", async () => {
    render(<ConnectionSection />);

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    expect(screen.getByLabelText("보드 레이트")).toBeInTheDocument();
    expect(screen.getByLabelText("이전 포트 자동연결")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결" })).toBeInTheDocument();

    // Flushes the rejected IPC call (no Tauri backend in tests) so later tests start clean.
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("writes a changed baud rate to the shared connection store", async () => {
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("보드 레이트"), { target: { value: "57600" } });

    expect(useConnectionStore.getState().baudRate).toBe(57_600);
  });

  it("colors the connection error paragraph via --conn-critical", async () => {
    render(<ConnectionSection />);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      useConnectionStore.setState({ error: "연결 실패" });
    });

    const errorParagraph = screen.getByText("연결 실패");
    expect(errorParagraph.className).toContain("text-[var(--conn-critical)]");
    expect(errorParagraph.className).not.toContain("text-red-500");
  });

  it("shows the port selector populated from the shared connection store", async () => {
    listPortsMock.mockResolvedValue(["/tmp/ttyVD-gui", "COM3"]);
    render(<ConnectionSection />);

    expect(await screen.findByRole("option", { name: "/tmp/ttyVD-gui" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM3" })).toBeInTheDocument();
  });

  it("shows the connected port name and baud rate as the field description", async () => {
    statusMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD-gui",
      baudRate: 115_200,
      virtualMode: false,
    });
    render(<ConnectionSection />);

    expect(await screen.findByText("/tmp/ttyVD-gui · 115200bps")).toBeInTheDocument();
  });

  it("shows disconnected text when there is no active connection", async () => {
    render(<ConnectionSection />);

    expect(await screen.findByText("연결 끊김")).toBeInTheDocument();
  });

  it("opens the connection panel with the selected port", async () => {
    listPortsMock.mockResolvedValue(["/tmp/ttyVD-gui"]);
    render(<ConnectionSection />);
    await screen.findByRole("option", { name: "/tmp/ttyVD-gui" });

    fireEvent.change(screen.getByLabelText("COM 포트"), {
      target: { value: "/tmp/ttyVD-gui" },
    });
    fireEvent.click(screen.getByRole("button", { name: "연결" }));

    expect(openConnectionPanelMock).toHaveBeenCalledWith("/tmp/ttyVD-gui");
  });
});
