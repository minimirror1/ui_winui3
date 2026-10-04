import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { relaunch } from "@tauri-apps/plugin-process";
import i18n from "@/i18n";
import { trafficDemoSetEnabled } from "@/ipc/diagnostics";
import { settingsPatch, setTheme } from "@/ipc/settings";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";
import { useThemeStore } from "@/stores/themeStore";
import { AppSection } from "./AppSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  setTheme: vi.fn(),
  settingsPatch: vi.fn(),
}));

vi.mock("@/ipc/diagnostics", () => ({
  trafficDemoSetEnabled: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

const settingsPatchMock = vi.mocked(settingsPatch);
const setThemeIpcMock = vi.mocked(setTheme);
const relaunchMock = vi.mocked(relaunch);
const trafficDemoSetEnabledMock = vi.mocked(trafficDemoSetEnabled);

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
    relaunchMock.mockReset().mockResolvedValue(undefined as never);
    trafficDemoSetEnabledMock.mockReset().mockResolvedValue(undefined);
    act(() => useThemeStore.setState({ theme: "Default" }));
    act(() => useSerialMonitorStore.getState().reset());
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

  it("moves the virtual-traffic toggle into the App section", async () => {
    renderAppSection();
    const demoSwitch = screen.getByRole("switch", { name: "가상 트래픽 끔" });
    expect(demoSwitch).toHaveAttribute("aria-checked", "false");

    await act(async () => {
      fireEvent.click(demoSwitch);
    });

    expect(useSerialMonitorStore.getState().isDemoEnabled).toBe(true);
    expect(trafficDemoSetEnabledMock).toHaveBeenCalledWith(true);
  });

  it("opens the serial monitor route", async () => {
    renderAppSection();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "열기" }));
    });

    expect(screen.getByText("시리얼 모니터 화면")).toBeInTheDocument();
  });

  it("changing the theme opens the restart prompt", async () => {
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    expect(screen.getByText("프로그램을 다시 시작할까요?")).toBeInTheDocument();
  });

  it("나중에 closes the restart prompt without restarting", async () => {
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "나중에" }));
    });

    expect(screen.queryByText("프로그램을 다시 시작할까요?")).not.toBeInTheDocument();
    expect(relaunchMock).not.toHaveBeenCalled();
  });

  it("지금 다시 시작 restarts the app", async () => {
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 다시 시작" }));
    });

    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });

  it("shows the failure dialog when relaunch rejects", async () => {
    relaunchMock.mockRejectedValue(new Error("boom"));
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "지금 다시 시작" }));
    });

    expect(screen.getByText("다시 시작할 수 없음")).toBeInTheDocument();
  });
});
