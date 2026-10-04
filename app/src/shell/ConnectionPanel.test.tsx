import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import { setVirtualMode } from "@/ipc/settings";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { ConnectionPanel } from "./ConnectionPanel";

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  setVirtualMode: vi.fn(),
}));

const listPortsMock = vi.mocked(listSerialPorts);
const connectMock = vi.mocked(serialConnect);
const disconnectMock = vi.mocked(serialDisconnect);
const statusMock = vi.mocked(serialStatus);
const setVirtualModeMock = vi.mocked(setVirtualMode);

const DISCONNECTED = { connected: false, port: null, baudRate: null, virtualMode: false };

describe("shell — ConnectionPanel", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    localStorage.clear();
    listPortsMock.mockReset().mockResolvedValue(["COM3", "COM4"]);
    connectMock.mockReset();
    disconnectMock.mockReset();
    statusMock.mockReset().mockResolvedValue(DISCONNECTED);
    setVirtualModeMock.mockReset().mockResolvedValue(undefined as never);
  });

  it("starts closed and shows the disconnected status via the trigger's title", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결 상태" })).toHaveAttribute(
      "title",
      "연결 끊김",
    );
  });

  it("lists ports once opened", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(listPortsMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("option", { name: "COM3" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "COM4" })).toBeInTheDocument();
  });

  it("connects to the selected port", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    expect(screen.getByText("연결됨")).toBeInTheDocument();
  });

  it("sends the panel's selected baud rate on connect", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.change(screen.getByLabelText("보드 레이트"), { target: { value: "57600" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "COM3",
      baudRate: 57_600,
      virtualMode: false,
    });
  });

  it("records a successful connect in acc:recentPorts and renders it as a quick choice next time", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });

    const { unmount } = render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(JSON.parse(localStorage.getItem("acc:recentPorts") ?? "[]")).toEqual(["COM3"]);

    unmount();
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: "COM3" })).toBeInTheDocument();
  });

  it("ignores corrupt acc:recentPorts storage instead of throwing", async () => {
    localStorage.setItem("acc:recentPorts", "not json");

    expect(() => render(<ConnectionPanel />)).not.toThrow();
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: "COM3" })).not.toBeInTheDocument();
  });

  it("renders the virtual mode description text", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("가상 장치 시뮬레이션 활성화")).toBeInTheDocument();
  });

  it("disconnects an active connection", async () => {
    statusMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    disconnectMock.mockResolvedValue(DISCONNECTED);

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 해제" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "연결 상태" })).toHaveTextContent("연결 끊김");
  });

  it("enables connecting in virtual mode without a port and persists the toggle", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: null,
      baudRate: 115_200,
      virtualMode: true,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    const connectButton = screen.getByRole("button", { name: /^연결$/ });
    expect(connectButton).toBeDisabled();

    fireEvent.click(screen.getByRole("switch", { name: "가상 모드" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(setVirtualModeMock).toHaveBeenCalledWith(true);
    expect(connectButton).not.toBeDisabled();

    fireEvent.click(connectButton);
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({ port: "", baudRate: 115_200, virtualMode: true });
  });

  it("connects to a typed port path instead of the enumerated selection", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: "/tmp/ttyVD0",
      baudRate: 115_200,
      virtualMode: false,
    });

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("포트 경로 직접 입력"), {
      target: { value: "/tmp/ttyVD0" },
    });
    expect(screen.getByRole("switch", { name: "가상 모드" })).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(connectMock).toHaveBeenCalledWith({
      port: "/tmp/ttyVD0",
      baudRate: 115_200,
      virtualMode: false,
    });
    expect(setVirtualModeMock).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "가상 모드" })).not.toBeChecked();
  });

  it("colors the connection error paragraph via --conn-critical", async () => {
    connectMock.mockRejectedValue(new Error("connect failed"));

    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.change(screen.getByLabelText("COM 포트"), { target: { value: "COM3" } });
    fireEvent.click(screen.getByRole("button", { name: /^연결$/ }));
    await act(async () => {
      await Promise.resolve();
    });

    const errorParagraph = screen.getByText("connect failed");
    expect(errorParagraph.className).toContain("text-[var(--conn-critical)]");
    expect(errorParagraph.className).not.toContain("text-red-500");
  });

  it("closes when clicking outside the panel", async () => {
    render(<ConnectionPanel />);
    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button", { name: "연결 상태" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
