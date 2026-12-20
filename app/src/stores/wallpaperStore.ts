import { create } from "zustand";
import i18n from "@/i18n";
import {
  getWallpaperStatus,
  previewWallpaperInBrowser,
  restorePreviousWallpaper,
  setWallpaperFitMode,
  setWallpaperFromFile,
  wallpaperErrorCode,
} from "@/ipc/wallpaper";
import type { WallpaperApplied } from "@/ipc/wallpaperPhone";
import type { WallpaperFitModeDto } from "@/ipc/WallpaperFitModeDto";
import type { WallpaperStatusDto } from "@/ipc/WallpaperStatusDto";
import { useToastStore } from "@/stores/toastStore";

type Operation = "load" | "apply" | "fit" | "restore";

/** i18n keys by `WALLPAPER_…` code; anything else gets the operation's own sentence. */
const ERROR_KEYS: Record<string, string> = {
  UNSUPPORTED: "Wallpaper_Error_Unsupported",
  POLICY_LOCKED: "Wallpaper_Error_PolicyLocked",
  READ: "Wallpaper_Error_Decode",
  UNSUPPORTED_FORMAT: "Wallpaper_Error_Decode",
  TOO_LARGE: "Wallpaper_Error_Decode",
  DECODE: "Wallpaper_Error_Decode",
  NO_BACKUP: "Wallpaper_Restore_None",
};
const OPERATION_ERROR_KEYS: Record<Operation, string> = {
  load: "Wallpaper_Error_Status",
  apply: "Wallpaper_Error_Apply",
  fit: "Wallpaper_Error_Apply",
  restore: "Wallpaper_Error_Restore",
};

interface WallpaperState {
  /** `null` until the first read. */
  status: WallpaperStatusDto | null;
  busy: Operation | null;
  error: { operation: Operation; messageKey: string; detail: string } | null;
  load: () => Promise<void>;
  applyFile: (path: string) => Promise<void>;
  /** Browser preview: shows the file without applying anything. */
  previewFile: (file: File) => Promise<void>;
  setFit: (fit: WallpaperFitModeDto) => Promise<void>;
  restore: () => Promise<void>;
  /** A phone's collage became the wallpaper (Rust did it): takes the new status and says so, with Undo. */
  collageApplied: (applied: WallpaperApplied) => void;
  clearError: () => void;
}

/**
 * The PC wallpaper (설정 › 바탕화면). A store rather than card state because a toast's Undo can outlive the
 * tab. Every command answers with the new status; one runs at a time, and a call while another runs is dropped.
 */
export const useWallpaperStore = create<WallpaperState>((set, get) => {
  /** Runs `command` and takes its status. Resolves to whether it succeeded. */
  const run = async (operation: Operation, command: () => Promise<WallpaperStatusDto>): Promise<boolean> => {
    if (get().busy) {
      return false;
    }
    set({ busy: operation, error: null });
    try {
      set({ status: await command() });
      return true;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const messageKey = ERROR_KEYS[wallpaperErrorCode(detail) ?? ""] ?? OPERATION_ERROR_KEYS[operation];
      set({ error: { operation, messageKey, detail } });
      return false;
    } finally {
      set({ busy: null });
    }
  };

  const apply = async (path: string, fit: WallpaperFitModeDto) => {
    const before = get().status;
    if (!(await run("apply", () => setWallpaperFromFile(path, fit)))) {
      return;
    }
    const previous = before?.current;
    showApplied(i18n.t("Wallpaper_Applied_Toast"), previous ? { path: previous.path, fit: before.fitMode } : null);
  };

  /** Undo goes back to the photo this one replaced, or to the wallpaper from before the app. */
  const showApplied = (message: string, previous: WallpaperApplied["undo"]) => {
    const undo = previous
      ? () => void apply(previous.path, previous.fit)
      : get().status?.hasBackup
        ? () => void get().restore()
        : undefined;
    useToastStore.getState().show(message, {
      variant: "success",
      ...(undo && { action: { label: i18n.t("Wallpaper_Undo"), onClick: undo }, durationMs: 10_000 }),
    });
  };

  return {
    status: null,
    busy: null,
    error: null,
    load: async () => {
      await run("load", getWallpaperStatus);
    },
    applyFile: (path) => apply(path, get().status?.fitMode ?? "fill"),
    previewFile: async (file) => {
      await run("apply", () => previewWallpaperInBrowser(file));
    },
    setFit: async (fit) => {
      await run("fit", () => setWallpaperFitMode(fit));
    },
    restore: async () => {
      if (await run("restore", restorePreviousWallpaper)) {
        useToastStore.getState().show(i18n.t("Wallpaper_Restored_Toast"), { variant: "success" });
      }
    },
    collageApplied: ({ status, count, undo }) => {
      set({ status, error: null });
      showApplied(i18n.t("Wallpaper_Applied_Toast_Collage", { count }), undo);
    },
    clearError: () => set({ error: null }),
  };
});
