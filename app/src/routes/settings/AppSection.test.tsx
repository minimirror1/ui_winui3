import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { relaunch } from "@tauri-apps/plugin-process";
import i18n from "@/i18n";
import { settingsPatch, setTheme } from "@/ipc/settings";
import { useThemeStore } from "@/stores/themeStore";
import { AppSection } from "./AppSection";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no backend")),
  setTheme: vi.fn(),
  settingsPatch: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

const settingsPatchMock = vi.mocked(settingsPatch);
const setThemeIpcMock = vi.mocked(setTheme);
const relaunchMock = vi.mocked(relaunch);

function renderAppSection() {
  return render(<AppSection />);
}

describe("Settings — App section", () => {
  beforeEach(() => {
    settingsPatchMock.mockReset().mockResolvedValue({} as never);
    setThemeIpcMock.mockReset().mockResolvedValue({} as never);
    relaunchMock.mockReset().mockResolvedValue(undefined as never);
    act(() => useThemeStore.setState({ theme: "Default", lastSaveFailed: false }));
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

  it("offers Simplified Chinese and persists zh-CN", async () => {
    renderAppSection();
    const select = screen.getByLabelText("언어") as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(["한국어", "English", "中文 (简体)"]);

    await act(async () => {
      fireEvent.change(select, { target: { value: "zh-CN" } });
    });

    expect(i18n.language).toBe("zh");
    expect(settingsPatchMock).toHaveBeenCalledWith({ language: "zh-CN" });
    expect(screen.getByLabelText("语言")).toHaveValue("zh-CN");
  });

  it("no longer renders the virtual-traffic toggle (moved to AdvancedSection)", () => {
    renderAppSection();

    expect(screen.queryByRole("switch", { name: /가상 트래픽/ })).not.toBeInTheDocument();
  });

  it("no longer renders the serial monitor shortcut", () => {
    renderAppSection();

    expect(screen.queryByRole("button", { name: "열기" })).not.toBeInTheDocument();
  });

  it("changing the theme opens the restart prompt", async () => {
    renderAppSection();
    const select = screen.getByLabelText("화면 모드") as HTMLSelectElement;

    await act(async () => {
      fireEvent.change(select, { target: { value: "Dark" } });
    });

    expect(screen.getByText("프로그램을 다시 시작하시겠습니까?")).toBeInTheDocument();
  });

  it("the restart prompt says the mode was saved only while the save has not failed", async () => {
    renderAppSection();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("화면 모드"), { target: { value: "Dark" } });
    });
    expect(screen.getByText(/화면 모드가 저장되었습니다/)).toBeInTheDocument();

    // The store reports the real save failure after the prompt opened (the IPC answers later).
    act(() => useThemeStore.setState({ lastSaveFailed: true }));

    expect(screen.queryByText(/저장됐습니다/)).not.toBeInTheDocument();
    expect(screen.getByText(i18n.t("ThemeRestart_Content_SaveFailed"))).toBeInTheDocument();
    expect(i18n.t("ThemeRestart_Content_SaveFailed")).toContain("저장하지 못했습니다");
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

    expect(screen.queryByText("프로그램을 다시 시작하시겠습니까?")).not.toBeInTheDocument();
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
