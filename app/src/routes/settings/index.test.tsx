import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SettingsRoute from "./index";

describe("Settings — page composition", () => {
  it("renders the header actions and every section", async () => {
    render(
      <MemoryRouter>
        <SettingsRoute />
      </MemoryRouter>,
    );

    expect(screen.getByText("설정")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "설정파일 폴더 열기" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "설정파일 열기" })).toBeInTheDocument();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    expect(screen.getByText("통신 설정")).toBeInTheDocument();
    expect(screen.getByText("앱 설정")).toBeInTheDocument();

    // Flushes the rejected IPC calls every section fires on mount (no Tauri backend in tests).
    await act(async () => {
      await Promise.resolve();
    });
  });
});
