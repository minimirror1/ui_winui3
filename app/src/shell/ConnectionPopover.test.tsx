import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSerialPorts, serialConnect, serialDisconnect, serialStatus } from "@/ipc/serial";
import { setVirtualMode } from "@/ipc/settings";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { ConnectionPopover } from "./ConnectionPopover";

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

describe("shell — ConnectionPopover", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
    listPortsMock.mockReset().mockResolvedValue(["COM3", "COM4"]);
    connectMock.mockReset();
    disconnectMock.mockReset();
    statusMock.mockReset().mockResolvedValue(DISCONNECTED);
    setVirtualModeMock.mockReset().mockResolvedValue(undefined as never);
  });

  it("starts closed and shows the disconnected status via the trigger's title", async () => {
    render(<ConnectionPopover />);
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
    render(<ConnectionPopover />);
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

    render(<ConnectionPopover />);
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

    const plugIcon = screen.getByRole("button", { name: "연결 상태" }).querySelector("svg");
    expect(plugIcon?.getAttribute("class")).toContain("text-[var(--conn-success-fg)]");
    expect(plugIcon?.getAttribute("class")).not.toContain("142_71");
  });

  it("disconnects an active connection", async () => {
    statusMock.mockResolvedValue({
      connected: true,
      port: "COM3",
      baudRate: 115_200,
      virtualMode: false,
    });
    disconnectMock.mockResolvedValue(DISCONNECTED);

    render(<ConnectionPopover />);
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
    expect(screen.getByText("연결 끊김")).toBeInTheDocument();
  });

  it("enables connecting in virtual mode without a port and persists the toggle", async () => {
    connectMock.mockResolvedValue({
      connected: true,
      port: null,
      baudRate: 115_200,
      virtualMode: true,
    });

    render(<ConnectionPopover />);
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

    render(<ConnectionPopover />);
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

    render(<ConnectionPopover />);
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
    render(<ConnectionPopover />);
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
