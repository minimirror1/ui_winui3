import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  getWallpaperStatus,
  restorePreviousWallpaper,
  setWallpaperFitMode,
  setWallpaperFromFile,
  wallpaperErrorCode,
} from "./wallpaper";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: vi.fn() }));

describe("ipc/wallpaper", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset().mockResolvedValue("status");
    vi.mocked(isTauri).mockReturnValue(true);
  });

  it("calls each command with the argument names Rust expects", async () => {
    await getWallpaperStatus();
    await setWallpaperFromFile("C:\\a.jpg", "center");
    await setWallpaperFitMode("tile");
    await restorePreviousWallpaper();
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["wallpaper_get_status"],
      ["wallpaper_set_from_file", { path: "C:\\a.jpg", fit: "center" }],
      ["wallpaper_set_fit_mode", { fit: "tile" }],
      ["wallpaper_restore_previous"],
    ]);
  });

  it("answers from memory without a backend", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    expect(await getWallpaperStatus()).toMatchObject({ current: null, hasBackup: false, fitMode: "fill" });
    await setWallpaperFitMode("span");
    expect((await getWallpaperStatus()).fitMode).toBe("span");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("reads the code off an error", () => {
    expect(wallpaperErrorCode("WALLPAPER_POLICY_LOCKED: locked")).toBe("POLICY_LOCKED");
    expect(wallpaperErrorCode("something else")).toBeNull();
  });
});
