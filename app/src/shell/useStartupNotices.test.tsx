import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import i18n from "@/i18n";
import { getAppVersion } from "@/ipc/app";
import { settingsTakeStartupNotices } from "@/ipc/settings";
import type { SettingsRecoveryDto } from "@/ipc/SettingsRecoveryDto";
import { useToastStore } from "@/stores/toastStore";
import { useNavigationRequestStore } from "./navigationRequest";
import { LAST_SEEN_VERSION_KEY, useStartupNotices } from "./useStartupNotices";

vi.mock("@/ipc/settings", () => ({ settingsTakeStartupNotices: vi.fn() }));
vi.mock("@/ipc/app", () => ({ getAppVersion: vi.fn() }));

const versionMock = vi.mocked(getAppVersion);

const takeMock = vi.mocked(settingsTakeStartupNotices);

const CORRUPT_APP_SETTINGS: SettingsRecoveryDto = {
  file: "C:\\Users\\op\\AppData\\Local\\acc\\app-settings.json",
  backupPath: "C:\\Users\\op\\AppData\\Local\\acc\\app-settings.json.corrupt",
  reason: "corrupt",
};

/** Emulates the Rust take-once command: the first call drains the list, later calls get `[]`. */
function takeOnce(notices: SettingsRecoveryDto[]) {
  let pending = notices;
  takeMock.mockImplementation(() => {
    const taken = pending;
    pending = [];
    return Promise.resolve(taken);
  });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("shell — useStartupNotices", () => {
  beforeEach(async () => {
    takeMock.mockReset();
    versionMock.mockReset().mockRejectedValue(new Error("no backend"));
    localStorage.clear();
    useToastStore.setState({ toasts: [] });
    useNavigationRequestStore.setState({ request: null });
    await i18n.changeLanguage("ko");
  });

  it("shows one persistent toast per reset file, naming the backup path", async () => {
    takeOnce([CORRUPT_APP_SETTINGS]);

    renderHook(() => useStartupNotices());
    await flush();

    const toasts = useToastStore.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].persistent).toBe(true);
    expect(toasts[0].message).toContain("app-settings.json");
    expect(toasts[0].message).toContain(CORRUPT_APP_SETTINGS.backupPath);
    expect(toasts[0].message).toContain("기본값으로 시작했습니다");
  });

  it("says the original is still in place when it could not be backed up", async () => {
    await i18n.changeLanguage("en");
    takeOnce([{ file: "/data/backend-settings.json", backupPath: null, reason: "unreadable" }]);

    renderHook(() => useStartupNotices());
    await flush();

    const [toast] = useToastStore.getState().toasts;
    expect(toast.message).toContain("backend-settings.json");
    expect(toast.message).toContain("is still at /data/backend-settings.json");
    expect(toast).toMatchObject({ variant: "warning", persistent: true });
  });

  it("shows nothing when no settings file was reset", async () => {
    takeOnce([]);

    renderHook(() => useStartupNotices());
    await flush();

    expect(takeMock).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("pulls once under StrictMode and re-renders, so the warning is shown once", async () => {
    takeOnce([CORRUPT_APP_SETTINGS]);

    const { rerender } = renderHook(() => useStartupNotices(), { wrapper: StrictMode });
    rerender();
    await flush();

    expect(takeMock).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("does not show the warning again after it was taken (a later mount gets nothing)", async () => {
    takeOnce([CORRUPT_APP_SETTINGS]);

    const first = renderHook(() => useStartupNotices());
    await flush();
    first.unmount();
    useToastStore.setState({ toasts: [] });
    renderHook(() => useStartupNotices());
    await flush();

    expect(takeMock).toHaveBeenCalledTimes(2);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("swallows a rejection (no Tauri backend)", async () => {
    takeMock.mockRejectedValue(new Error("no tauri"));

    renderHook(() => useStartupNotices());
    await flush();

    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  describe("after an update", () => {
    beforeEach(() => {
      takeMock.mockResolvedValue([]);
    });

    it("shows one success toast for the new version whose 새 기능 보기 opens the release notes", async () => {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, "1.1.19");
      versionMock.mockResolvedValue("1.1.20");

      renderHook(() => useStartupNotices());
      await flush();

      const toasts = useToastStore.getState().toasts;
      expect(toasts).toHaveLength(1);
      expect(toasts[0]).toMatchObject({ message: "v1.1.20로 업데이트했습니다", variant: "success" });
      expect(toasts[0].action?.label).toBe("새 기능 보기");
      toasts[0].action?.onClick();
      expect(useNavigationRequestStore.getState().request).toEqual({ to: "/release-notes", state: undefined });
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe("1.1.20");
    });

    it("stays silent on a first install and only remembers the version", async () => {
      versionMock.mockResolvedValue("1.1.20");

      renderHook(() => useStartupNotices());
      await flush();

      expect(useToastStore.getState().toasts).toEqual([]);
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe("1.1.20");
    });

    it("shows the toast once per version — the next launch of the same version says nothing", async () => {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, "1.1.19");
      versionMock.mockResolvedValue("1.1.20");

      const first = renderHook(() => useStartupNotices());
      await flush();
      first.unmount();
      renderHook(() => useStartupNotices());
      await flush();

      expect(useToastStore.getState().toasts).toHaveLength(1);
    });

    it("says nothing after a downgrade", async () => {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, "1.2.0");
      versionMock.mockResolvedValue("1.1.20");

      renderHook(() => useStartupNotices());
      await flush();

      expect(useToastStore.getState().toasts).toEqual([]);
      expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe("1.1.20");
    });
  });
});
