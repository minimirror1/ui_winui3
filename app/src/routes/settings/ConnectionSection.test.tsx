import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ConnectionSection } from "./ConnectionSection";

describe("Settings — Connection section", () => {
  it("renders the port, baud rate, virtual mode, and connect controls", async () => {
    render(<ConnectionSection />);

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    expect(screen.getByLabelText("COM 포트")).toBeInTheDocument();
    expect(screen.getByLabelText("보드 레이트")).toBeInTheDocument();
    expect(screen.getByLabelText("가상 모드")).toBeInTheDocument();
    expect(screen.getByLabelText("이전 포트 자동연결")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "연결" })).toBeInTheDocument();
    expect(screen.getByText("연결 끊김")).toBeInTheDocument();

    // Flushes the rejected IPC calls (no Tauri backend in tests) so later tests start clean.
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("colors the disconnected status chip via boolToColorBrush", async () => {
    const { container } = render(<ConnectionSection />);

    const icon = container.querySelector("svg.lucide-unplug");
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveStyle({ color: "var(--conn-disconnected)" });

    await act(async () => {
      await Promise.resolve();
    });
  });
});
