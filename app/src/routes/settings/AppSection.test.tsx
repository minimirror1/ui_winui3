import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import i18n from "@/i18n";
import { settingsPatch, setTheme } from "@/ipc/settings";
import { useThemeStore } from "@/stores/themeStore";
import { AppSection } from "./AppSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  setTheme: vi.fn(),
  settingsPatch: vi.fn(),
}));

const settingsPatchMock = vi.mocked(settingsPatch);
const setThemeIpcMock = vi.mocked(setTheme);

function renderAppSection() {
  return render(
    <MemoryRouter initialEntries={["/settings"]}>
      <Routes>
        <Route path="/settings" element={<AppSection />} />
        <Route path="/serial-monitor" element={<div>시리얼 모니터 화면</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Settings — App section", () => {
  beforeEach(() => {
    settingsPatchMock.mockReset().mockResolvedValue({} as never);
    setThemeIpcMock.mockReset().mockResolvedValue({} as never);
    act(() => useThemeStore.setState({ theme: "Default" }));
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("reflects and changes the theme through the shared theme store", async () => {
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;
    expect(select.value).toBe("Default");

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    expect(useThemeStore.getState().theme).toBe("Dark");
    expect(setThemeIpcMock).toHaveBeenCalledWith("Dark");
  });

  it("switching language updates i18n and persists the full locale code", async () => {
    renderAppSection();
    const select = screen.getByLabelText("언어") as HTMLSelectElement;
    expect(select.value).toBe("ko-KR");

    await act(async () => {
      fireEvent.change(select, { target: { value: "en-US" } });
    });

    expect(i18n.language).toBe("en");
    expect(settingsPatchMock).toHaveBeenCalledWith({ language: "en-US" });
  });

  it("opens the serial monitor route", async () => {
    renderAppSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "열기" }));
    });

    expect(screen.getByText("시리얼 모니터 화면")).toBeInTheDocument();
  });
});
