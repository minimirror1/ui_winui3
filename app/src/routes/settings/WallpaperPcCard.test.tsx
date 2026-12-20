import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { open } from "@tauri-apps/plugin-dialog";
import { hasTauriBackend } from "@/ipc/app";
import {
  getWallpaperStatus,
  openWallpaperFolder,
  previewWallpaperInBrowser,
  restorePreviousWallpaper,
  setWallpaperFitMode,
  setWallpaperFromFile,
} from "@/ipc/wallpaper";
import type { WallpaperStatusDto } from "@/ipc/WallpaperStatusDto";
import { useToastStore } from "@/stores/toastStore";
import { useWallpaperStore } from "@/stores/wallpaperStore";
import { WallpaperPcCard } from "./WallpaperPcCard";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@/ipc/app", () => ({ hasTauriBackend: vi.fn() }));
vi.mock("@/ipc/wallpaper", async (importOriginal) => ({
  wallpaperErrorCode: (await importOriginal<typeof import("@/ipc/wallpaper")>()).wallpaperErrorCode,
  getWallpaperStatus: vi.fn(),
  setWallpaperFromFile: vi.fn(),
  setWallpaperFitMode: vi.fn(),
  restorePreviousWallpaper: vi.fn(),
  openWallpaperFolder: vi.fn(),
  previewWallpaperInBrowser: vi.fn(),
}));

const statusMock = vi.mocked(getWallpaperStatus);
const applyMock = vi.mocked(setWallpaperFromFile);
const fitMock = vi.mocked(setWallpaperFitMode);
const restoreMock = vi.mocked(restorePreviousWallpaper);
const openMock = vi.mocked(open);

const status = (patch: Partial<WallpaperStatusDto> = {}): WallpaperStatusDto => ({
  supported: true,
  policyLocked: false,
  current: null,
  hasBackup: false,
  backupAt: null,
  fitMode: "fill",
  storageDir: "C:\\Users\\store\\AppData\\Local\\com.animatronics.controlcenter\\wallpaper",
  monitor: { width: 2560, height: 1440 },
  ...patch,
});

const photo = (fileName: string, appliedAt = new Date().toISOString()) => ({
  path: `C:\\store\\${fileName}`,
  fileName,
  appliedAt,
  width: 4000,
  height: 3000,
  collageCount: null,
  preview: "data:image/jpeg;base64,AAAA",
});

const applied = (fileName: string, patch: Partial<WallpaperStatusDto> = {}) =>
  status({ current: photo(fileName), hasBackup: true, backupAt: "2026-12-19T03:00:00Z", ...patch });

const pickButton = () => screen.getByRole("button", { name: "PC에서 사진 선택…" });
const restoreButton = () => screen.getByRole("button", { name: "이전 배경화면 복원" });
const fitSelect = () => screen.getByRole("combobox", { name: "맞춤 방식" });

async function renderWith(initial: WallpaperStatusDto) {
  statusMock.mockResolvedValue(initial);
  const view = render(<WallpaperPcCard />);
  await screen.findByText(/주 모니터/);
  return view;
}

describe("Settings — WallpaperPcCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(hasTauriBackend).mockReturnValue(true);
    useWallpaperStore.setState({ status: null, busy: null, error: null });
    useToastStore.setState({ toasts: [] });
  });

  it("shows the empty state, the monitor and the folder, with restore off, when nothing is applied", async () => {
    const { container } = await renderWith(status());

    expect(screen.getByText("이 앱에서 적용한 바탕화면이 없습니다.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(container).toHaveTextContent("주 모니터 2560×1440 · 맞춤 방식 채우기");
    expect(container).toHaveTextContent("C:\\Users\\store\\AppData\\Local\\com.animatronics.controlcenter\\wallpaper");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(restoreButton()).toBeDisabled();
    expect(screen.getByText("복원할 백업이 없습니다.")).toBeInTheDocument();
    expect(pickButton()).toBeEnabled();
  });

  it("shows the current photo with its file name and when it was applied", async () => {
    const { container } = await renderWith(applied("매장.jpg"));

    expect(screen.getByRole("img", { name: "현재 바탕화면 미리보기: 매장.jpg" })).toBeInTheDocument();
    expect(container).toHaveTextContent("현재: 매장.jpg · 모든 모니터 동일");
    expect(screen.getByRole("status")).toHaveTextContent(/^적용됨 · 오늘 \d\d:\d\d$/);
  });

  it("dates a photo that was not applied today", async () => {
    await renderWith(status({ current: photo("a.jpg", "2026-01-02T03:04:00Z") }));
    expect(screen.getByRole("status")).toHaveTextContent(/^적용됨 · 2026-01-0\d \d\d:\d\d$/);
  });

  it("applies the picked photo with the current fit, then offers Undo back to the photo before it", async () => {
    await renderWith(applied("before.jpg", { fitMode: "fit" }));
    openMock.mockResolvedValue("C:\\pics\\new.webp");
    applyMock.mockResolvedValue(applied("new.webp", { fitMode: "fit" }));

    fireEvent.click(pickButton());

    expect(await screen.findByRole("img", { name: /new\.webp/ })).toBeInTheDocument();
    expect(openMock).toHaveBeenCalledWith({
      multiple: false,
      filters: [{ name: "사진", extensions: ["jpg", "jpeg", "png", "bmp", "webp"] }],
    });
    expect(applyMock).toHaveBeenCalledWith("C:\\pics\\new.webp", "fit");
    const [toast] = useToastStore.getState().toasts;
    expect(toast).toMatchObject({ message: "바탕화면을 변경했습니다.", variant: "success" });
    expect(toast.action?.label).toBe("되돌리기");

    await act(async () => toast.action?.onClick());
    expect(applyMock).toHaveBeenLastCalledWith("C:\\store\\before.jpg", "fit");
  });

  it("Undo after the first photo restores the wallpaper from before the app", async () => {
    await renderWith(status());
    openMock.mockResolvedValue("C:\\pics\\new.jpg");
    applyMock.mockResolvedValue(applied("new.jpg"));
    restoreMock.mockResolvedValue(status({ hasBackup: true, backupAt: "2026-12-19T03:00:00Z" }));

    fireEvent.click(pickButton());
    await screen.findByRole("img");
    await act(async () => useToastStore.getState().toasts[0].action?.onClick());

    expect(restoreMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("이 앱에서 적용한 바탕화면이 없습니다.")).toBeInTheDocument();
  });

  it("does nothing when the picker is cancelled", async () => {
    await renderWith(status());
    openMock.mockResolvedValue(null);
    fireEvent.click(pickButton());
    await act(async () => {});
    expect(applyMock).not.toHaveBeenCalled();
  });

  it("shows a photo that cannot be opened inline, with the failed pill and no toast", async () => {
    await renderWith(status());
    openMock.mockResolvedValue("C:\\pics\\bad.jpg");
    applyMock.mockRejectedValue("WALLPAPER_DECODE: the photo could not be decoded: eof");

    fireEvent.click(pickButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("사진을 열 수 없습니다. 다른 파일을 선택하십시오.");
    expect(screen.getByRole("status")).toHaveTextContent("변경 실패");
    expect(useToastStore.getState().toasts).toEqual([]);
    expect(pickButton()).toBeEnabled();
  });

  it("changing the fit calls the command and shows the answer", async () => {
    await renderWith(applied("a.jpg"));
    fitMock.mockResolvedValue(applied("a.jpg", { fitMode: "span" }));

    fireEvent.change(fitSelect(), { target: { value: "span" } });

    expect(fitMock).toHaveBeenCalledWith("span");
    await waitFor(() => expect(fitSelect()).toHaveValue("span"));
    expect(screen.queryByText(/모든 모니터 동일/)).not.toBeInTheDocument();
  });

  it("keeps the old fit when the change fails", async () => {
    await renderWith(applied("a.jpg"));
    fitMock.mockRejectedValue("WALLPAPER_APPLY: the wallpaper could not be applied: denied");

    fireEvent.change(fitSelect(), { target: { value: "fit" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("바탕화면을 변경하지 못했습니다.");
    expect(fitSelect()).toHaveValue("fill");
  });

  it("restores the previous wallpaper when there is a backup", async () => {
    await renderWith(applied("a.jpg"));
    restoreMock.mockResolvedValue(status({ hasBackup: true, backupAt: "2026-12-19T03:00:00Z" }));
    expect(screen.getByText(/배경화면\(2026-12-\d\d 백업\)으로 되돌립니다/)).toBeInTheDocument();
    expect(restoreButton()).toBeEnabled();

    fireEvent.click(restoreButton());

    await waitFor(() => expect(screen.queryByRole("img")).not.toBeInTheDocument());
    expect(restoreMock).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts[0].message).toBe("이전 배경화면으로 되돌렸습니다.");
  });

  it("opens the storage folder", async () => {
    await renderWith(status());
    vi.mocked(openWallpaperFolder).mockResolvedValue();
    fireEvent.click(screen.getByRole("button", { name: "저장 폴더 열기" }));
    expect(openWallpaperFolder).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ policyLocked: true }, "관리자 정책으로 바탕화면 변경이 잠겨 있습니다. IT 담당자에게 문의하십시오."],
    [{ supported: false }, "이 운영체제에서는 바탕화면을 변경할 수 없습니다."],
  ])("explains and turns off every change when %o", async (patch, message) => {
    await renderWith(applied("a.jpg", patch));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(pickButton()).toBeDisabled();
    expect(fitSelect()).toBeDisabled();
    expect(restoreButton()).toBeDisabled();
  });

  it("reports a status that cannot be read and keeps the controls off", async () => {
    statusMock.mockRejectedValue("no data dir");
    render(<WallpaperPcCard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("바탕화면 정보를 읽지 못했습니다.");
    expect(pickButton()).toBeDisabled();
  });

  it("names a phone collage by its photos and layout instead of its file", async () => {
    await renderWith(status({ current: { ...photo("wallpaper-1.jpg"), collageCount: 5 } }));
    expect(screen.getByRole("img", { name: "현재 바탕화면 미리보기: 휴대폰 콜라주 5장 (3+2)" })).toBeInTheDocument();
    expect(screen.getByText("휴대폰 콜라주 5장 (3+2)")).toBeInTheDocument();
    expect(screen.queryByText(/wallpaper-1/)).not.toBeInTheDocument();
  });

  it("in a browser, previews a file from the file input without the dialog, the command or a toast", async () => {
    vi.mocked(hasTauriBackend).mockReturnValue(false);
    vi.mocked(previewWallpaperInBrowser).mockResolvedValue(status({ current: photo("local.png") }));
    await renderWith(status());
    const input = screen.getByLabelText<HTMLInputElement>("사진 파일", { selector: "input" });
    const clicked = vi.spyOn(input, "click").mockImplementation(() => {});

    fireEvent.click(pickButton());
    expect(clicked).toHaveBeenCalled();
    const file = new File(["x"], "local.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole("img", { name: /local\.png/ })).toBeInTheDocument();
    expect(previewWallpaperInBrowser).toHaveBeenCalledWith(file);
    expect(openMock).not.toHaveBeenCalled();
    expect(applyMock).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(useToastStore.getState().toasts).toEqual([]);
  });
});
