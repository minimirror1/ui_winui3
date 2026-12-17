import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ko from "@/i18n/ko.json";
import { hasTauriBackend } from "@/ipc/app";
import {
  legacyImportApply,
  legacyImportDecline,
  legacyImportPreview,
  legacyImportStatus,
  legacyRemovalDecline,
  legacyRemovalRun,
} from "@/ipc/legacyImport";
import type { LegacyImportEntryDto } from "@/ipc/LegacyImportEntryDto";
import type { LegacyImportResultDto } from "@/ipc/LegacyImportResultDto";
import type { LegacyImportStatusDto } from "@/ipc/LegacyImportStatusDto";
import { getAppSettings } from "@/ipc/settings";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useThemeStore } from "@/stores/themeStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { LegacyImportDialog } from "./LegacyImportDialog";

vi.mock("@/ipc/app", () => ({ hasTauriBackend: vi.fn() }));
vi.mock("@/ipc/legacyImport", () => ({
  legacyImportStatus: vi.fn(),
  legacyImportPreview: vi.fn(),
  legacyImportApply: vi.fn(),
  legacyImportDecline: vi.fn(),
  legacyRemovalRun: vi.fn(),
  legacyRemovalDecline: vi.fn(),
}));
vi.mock("@/ipc/settings", () => ({ getAppSettings: vi.fn() }));

const backendMock = vi.mocked(hasTauriBackend);
const statusMock = vi.mocked(legacyImportStatus);
const previewMock = vi.mocked(legacyImportPreview);
const applyMock = vi.mocked(legacyImportApply);
const declineMock = vi.mocked(legacyImportDecline);
const removeMock = vi.mocked(legacyRemovalRun);
const removalDeclineMock = vi.mocked(legacyRemovalDecline);

const status = (patch: Partial<LegacyImportStatusDto> = {}): LegacyImportStatusDto => ({
  supported: true,
  prompt: "import",
  sourcePath: "C:\\Users\\op\\AppData\\Local\\Packages\\AnimatronicsControlCenter_x\\LocalState",
  candidates: 1,
  ...patch,
});

const entry = (patch: Partial<LegacyImportEntryDto> & { field: string }): LegacyImportEntryDto => ({
  action: "import",
  reason: null,
  value: { text: null, flag: null, count: null, secret: false },
  ...patch,
});

const ENTRIES: LegacyImportEntryDto[] = [
  entry({ field: "comPort", value: { text: "COM7", flag: null, count: null, secret: false } }),
  entry({ field: "theme", action: "keep", value: { text: "Dark", flag: null, count: null, secret: false } }),
  entry({ field: "virtualMode", action: "same", value: { text: null, flag: false, count: null, secret: false } }),
  entry({ field: "bearerToken", value: { text: null, flag: null, count: null, secret: true } }),
  entry({ field: "apiKey", action: "skip", reason: "secretStore" }),
];

const result = (patch: Partial<LegacyImportResultDto> = {}): LegacyImportResultDto => ({
  imported: 2,
  kept: 1,
  same: 1,
  notImported: [entry({ field: "apiKey", action: "skip", reason: "secretStore" })],
  restartRecommended: false,
  removalAvailable: true,
  ...patch,
});

const hydrates = { theme: vi.fn(), backend: vi.fn(), time: vi.fn() };

describe("LegacyImportDialog", () => {
  beforeEach(() => {
    for (const mock of [statusMock, previewMock, applyMock, declineMock, removeMock, removalDeclineMock]) {
      mock.mockReset();
    }
    backendMock.mockReset().mockReturnValue(true);
    vi.mocked(getAppSettings).mockReset().mockRejectedValue(new Error("no backend"));
    declineMock.mockResolvedValue(undefined);
    removalDeclineMock.mockResolvedValue(undefined);
    statusMock.mockResolvedValue(status());
    previewMock.mockResolvedValue({ found: true, sourcePath: status().sourcePath, entries: ENTRIES });
    for (const mock of Object.values(hydrates)) mock.mockReset().mockResolvedValue(undefined);
    useThemeStore.setState({ hydrate: hydrates.theme });
    useBackendSettingsStore.setState({ hydrate: hydrates.backend });
    useTimeSyncStore.setState({ hydrate: hydrates.time });
  });

  const findDialog = () => screen.findByRole("dialog");

  it("renders the preview: labels, masked secret, actions", async () => {
    render(<LegacyImportDialog enabled />);
    const dialog = await findDialog();

    expect(within(dialog).getByText(/설정을 찾았습니다\. 가져오시겠습니까\?/)).toBeInTheDocument();
    const rows = within(dialog).getAllByRole("row");
    expect(rows).toHaveLength(ENTRIES.length + 1);
    expect(within(dialog).getByRole("row", { name: /COM 포트 COM7 가져옵니다/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("row", { name: /테마 Dark 현재 값 유지/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("row", { name: /가상 모드 꺼짐 이미 같습니다/ })).toBeInTheDocument();
    expect(within(dialog).getByText("••••")).toBeInTheDocument();
    expect(within(dialog).getByRole("row", { name: /API 키 .*다시 입력/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/설정에서 직접 입력할 수 있습니다/)).toBeInTheDocument();
  });

  it("waits until enabled (the boot API-key prompt goes first)", async () => {
    const { rerender } = render(<LegacyImportDialog enabled={false} />);
    await act(async () => {});
    expect(statusMock).not.toHaveBeenCalled();
    rerender(<LegacyImportDialog enabled />);
    await findDialog();
    expect(statusMock).toHaveBeenCalledTimes(1);
  });

  it("is hidden without a Tauri backend (web preview)", async () => {
    backendMock.mockReturnValue(false);
    render(<LegacyImportDialog enabled />);
    await act(async () => {});
    expect(statusMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is hidden where unsupported (not Windows) or when Rust says nothing to ask", async () => {
    statusMock.mockResolvedValue(status({ supported: false, prompt: "none" }));
    const { unmount } = render(<LegacyImportDialog enabled />);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(previewMock).not.toHaveBeenCalled();
    unmount();

    statusMock.mockResolvedValue(status({ prompt: "none" }));
    render(<LegacyImportDialog enabled />);
    await act(async () => {});
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("decline calls the command and closes", async () => {
    render(<LegacyImportDialog enabled />);
    const dialog = await findDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "가져오지 않기" }));
    expect(declineMock).toHaveBeenCalledTimes(1);
    expect(applyMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Esc counts as a decline", async () => {
    render(<LegacyImportDialog enabled />);
    await findDialog();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(declineMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("apply calls the command, reloads the stores, then shows the summary and the removal offer", async () => {
    applyMock.mockResolvedValue(result());
    render(<LegacyImportDialog enabled />);
    const dialog = await findDialog();
    expect(within(dialog).queryByText(/구 버전 앱을 이 PC에서 제거하시겠습니까\?/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));

    expect(await screen.findByText("설정을 가져왔습니다")).toBeInTheDocument();
    expect(applyMock).toHaveBeenCalledTimes(1);
    expect(declineMock).not.toHaveBeenCalled();
    expect(hydrates.theme).toHaveBeenCalled();
    expect(hydrates.backend).toHaveBeenCalled();
    expect(hydrates.time).toHaveBeenCalled();
    expect(screen.getByText("가져옴 2개 · 현재 값 유지 1개 · 이미 같음 1개")).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /API 키 .*다시 입력/ })).toBeInTheDocument();
    expect(screen.getByText("구 버전 앱을 이 PC에서 제거하시겠습니까?")).toBeInTheDocument();
    expect(screen.getByText(/구 버전 설정도 함께 지워집니다/)).toBeInTheDocument();
  });

  it("offers no removal when the old app is no longer installed", async () => {
    applyMock.mockResolvedValue(result({ removalAvailable: false, restartRecommended: true }));
    render(<LegacyImportDialog enabled />);
    fireEvent.click(within(await findDialog()).getByRole("button", { name: "가져오기" }));

    await screen.findByText("설정을 가져왔습니다");
    expect(screen.queryByRole("button", { name: "제거" })).not.toBeInTheDocument();
    expect(screen.getByText(/다시 시작하면 적용됩니다/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(removalDeclineMock).not.toHaveBeenCalled();
  });

  it("shows an apply error inline and lets the user retry", async () => {
    applyMock.mockRejectedValueOnce(new Error("failed to write app-settings.json")).mockResolvedValueOnce(result());
    render(<LegacyImportDialog enabled />);
    const dialog = await findDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("설정을 가져오지 못했습니다");
    expect(declineMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));
    expect(await screen.findByText("설정을 가져왔습니다")).toBeInTheDocument();
  });

  it("removes after an import and shows the result", async () => {
    applyMock.mockResolvedValue(result());
    removeMock.mockResolvedValue({ outcome: "removed", detail: null });
    render(<LegacyImportDialog enabled />);
    fireEvent.click(within(await findDialog()).getByRole("button", { name: "가져오기" }));
    fireEvent.click(await screen.findByRole("button", { name: "제거" }));

    expect(await screen.findByText("구 버전 앱을 제거했습니다.")).toBeInTheDocument();
    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(removalDeclineMock).not.toHaveBeenCalled();
  });

  it("shows a removal failure with its detail, allows a retry, and Esc then records the decline", async () => {
    statusMock.mockResolvedValue(status({ prompt: "removal" }));
    removeMock
      .mockResolvedValueOnce({ outcome: "failed", detail: "Deployment failed with HRESULT: 0x80073D02" })
      .mockResolvedValueOnce({ outcome: "failed", detail: "still running" });
    render(<LegacyImportDialog enabled />);
    const dialog = await findDialog();
    expect(previewMock).not.toHaveBeenCalled();
    expect(within(dialog).getByText("구 버전 앱을 이 PC에서 제거하시겠습니까?")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "제거" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("제거하지 못했습니다");
    fireEvent.click(within(alert).getByRole("button", { name: "자세히" }));
    expect(alert).toHaveTextContent("0x80073D02");

    fireEvent.click(within(dialog).getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(removeMock).toHaveBeenCalledTimes(2));

    fireEvent.keyDown(document, { key: "Escape" });
    expect(removalDeclineMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeping the old app records the decline", async () => {
    statusMock.mockResolvedValue(status({ prompt: "removal" }));
    render(<LegacyImportDialog enabled />);
    fireEvent.click(within(await findDialog()).getByRole("button", { name: "그대로 두기" }));
    expect(removalDeclineMock).toHaveBeenCalledTimes(1);
    expect(removeMock).not.toHaveBeenCalled();
  });
});

describe("LegacyImport strings", () => {
  it("has a ko label for every row id, skip reason and action the Rust side sends", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const rust = readFileSync(path.resolve(here, "../../src-tauri/crates/acc-core/src/legacy_import.rs"), "utf8");
    const ids = [...rust.matchAll(/Self::\w+(?:\(_\))? => "(\w+)"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(35);
    const keys = ko as Record<string, string>;
    const missing = ids.filter(
      (id) =>
        !(`LegacyImport_Field_${id}` in keys) &&
        !(`LegacyImport_Reason_${id}` in keys) &&
        !(`LegacyImport_Action_${id}` in keys),
    );
    expect(missing).toEqual([]);
  });
});
