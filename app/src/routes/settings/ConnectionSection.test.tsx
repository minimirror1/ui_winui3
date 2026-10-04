import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { ConnectionSection } from "./ConnectionSection";

describe("Settings — Connection section", () => {
  beforeEach(() => {
    useConnectionStore.setState(connectionInitialState);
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
});
