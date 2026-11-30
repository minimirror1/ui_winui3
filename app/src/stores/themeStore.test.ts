import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { hasTauriBackend } from "@/ipc/app";
import { getAppSettings, setTheme as setThemeIpc } from "@/ipc/settings";
import { useThemeStore } from "./themeStore";
import { useToastStore } from "./toastStore";

vi.mock("@/ipc/app", () => ({ hasTauriBackend: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn(), setTheme: vi.fn() }));

const hasTauriBackendMock = vi.mocked(hasTauriBackend);
const getAppSettingsMock = vi.mocked(getAppSettings);
const setThemeIpcMock = vi.mocked(setThemeIpc);

/** Lets the `setThemeIpc(...).catch(...)` chain settle. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("useThemeStore save/load failures", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await i18n.changeLanguage("ko");
    localStorage.clear();
    useThemeStore.setState({ theme: "Default" });
    useToastStore.setState({ toasts: [] });
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
    vi.clearAllMocks();
  });

  it("a real save failure in Tauri warns and shows a toast, and keeps the applied theme", async () => {
    hasTauriBackendMock.mockReturnValue(true);
    setThemeIpcMock.mockRejectedValueOnce(new Error("disk full"));

    useThemeStore.getState().setTheme("Dark");
    await flush();

    expect(useThemeStore.getState().theme).toBe("Dark");
    expect(localStorage.getItem("acc:theme")).toBe("Dark");
    expect(warn).toHaveBeenCalled();
    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ message: i18n.t("ThemeSaveFailed_Toast"), variant: "warning", detail: "disk full" });
  });

  it("without a Tauri backend (web preview, tests) a save failure stays silent", async () => {
    hasTauriBackendMock.mockReturnValue(false);
    setThemeIpcMock.mockRejectedValueOnce(new Error("no backend"));

    useThemeStore.getState().setTheme("Light");
    await flush();

    expect(useThemeStore.getState().theme).toBe("Light");
    expect(localStorage.getItem("acc:theme")).toBe("Light");
    expect(warn).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("a real load failure in Tauri only warns and keeps the stored theme", async () => {
    hasTauriBackendMock.mockReturnValue(true);
    localStorage.setItem("acc:theme", "Dark");
    useThemeStore.setState({ theme: "Dark" });
    getAppSettingsMock.mockRejectedValueOnce(new Error("settings unreadable"));

    await useThemeStore.getState().hydrate();

    expect(useThemeStore.getState().theme).toBe("Dark");
    expect(warn).toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("without a Tauri backend a load failure stays silent", async () => {
    hasTauriBackendMock.mockReturnValue(false);
    getAppSettingsMock.mockRejectedValueOnce(new Error("no backend"));

    await useThemeStore.getState().hydrate();

    expect(warn).not.toHaveBeenCalled();
  });
});
