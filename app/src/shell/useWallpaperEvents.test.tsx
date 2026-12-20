import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { WALLPAPER_APPLIED_EVENT, WALLPAPER_PHONE_SESSION_EVENT } from "@/ipc/events";
import { restorePreviousWallpaper, setWallpaperFromFile } from "@/ipc/wallpaper";
import { getPhoneSession, type WallpaperApplied } from "@/ipc/wallpaperPhone";
import { useToastStore } from "@/stores/toastStore";
import { useWallpaperPhoneStore } from "@/stores/wallpaperPhoneStore";
import { useWallpaperStore } from "@/stores/wallpaperStore";
import { phoneSession, phoneStatus } from "@/test/wallpaperPhoneFixtures";
import { useWallpaperEvents } from "./useWallpaperEvents";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@/ipc/wallpaper");
vi.mock("@/ipc/wallpaperPhone");

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const emit = (event: string, payload: unknown) => act(async () => handlers.get(event)?.({ payload }));
const toasts = () => useToastStore.getState().toasts;

const applied = (undo: WallpaperApplied["undo"]): WallpaperApplied => ({
  status: {
    supported: true,
    policyLocked: false,
    current: {
      path: "C:\\store\\collage.jpg",
      fileName: "collage.jpg",
      appliedAt: "2026-12-20T01:41:52Z",
      width: 1920,
      height: 1080,
      collageCount: 6,
      preview: "data:image/jpeg;base64,AAAA",
    },
    hasBackup: true,
    backupAt: "2026-12-19T03:00:00Z",
    fitMode: "fill",
    storageDir: "C:\\store",
    monitor: { width: 1920, height: 1080 },
  },
  count: 6,
  undo,
});

beforeEach(async () => {
  vi.resetAllMocks();
  handlers.clear();
  useToastStore.setState({ toasts: [] });
  useWallpaperStore.setState({ status: null, busy: null, error: null });
  useWallpaperPhoneStore.setState({ status: phoneStatus({ session: phoneSession() }) });
  vi.mocked(listen).mockImplementation((event, handler) => {
    handlers.set(event, handler as never);
    return Promise.resolve(() => undefined);
  });
  renderHook(() => useWallpaperEvents());
  await act(async () => undefined);
});

it("shows a collage from the phone on the PC card and says so, with an undo to the photo before", async () => {
  const event = applied({ path: "C:\\store\\before.jpg", fit: "fit" });
  await emit(WALLPAPER_APPLIED_EVENT, event);

  expect(useWallpaperStore.getState().status).toBe(event.status);
  expect(toasts()).toHaveLength(1);
  expect(toasts()[0]).toMatchObject({
    message: "휴대폰에서 보낸 콜라주 6장을 바탕화면으로 적용했습니다.",
    variant: "success",
    action: { label: "되돌리기" },
  });

  await act(async () => toasts()[0].action?.onClick());
  expect(setWallpaperFromFile).toHaveBeenCalledWith("C:\\store\\before.jpg", "fit");
  expect(restorePreviousWallpaper).not.toHaveBeenCalled();
});

it("undoes the very first collage by restoring the wallpaper from before the app", async () => {
  await emit(WALLPAPER_APPLIED_EVENT, applied(null));
  await act(async () => toasts()[0].action?.onClick());
  expect(restorePreviousWallpaper).toHaveBeenCalled();
  expect(setWallpaperFromFile).not.toHaveBeenCalled();
});

it("re-reads the session when Rust says that it moved on", async () => {
  const editing = phoneSession({ kind: "editing", count: 3 });
  vi.mocked(getPhoneSession).mockResolvedValue(editing);
  await emit(WALLPAPER_PHONE_SESSION_EVENT, null);
  expect(useWallpaperPhoneStore.getState().status?.session).toBe(editing);
});
