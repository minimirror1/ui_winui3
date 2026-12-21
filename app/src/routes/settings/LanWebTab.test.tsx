import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/en.json";
import ko from "@/i18n/ko.json";
import zh from "@/i18n/zh.json";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanWebTab } from "./LanWebTab";
import { lanWebConfigure, lanWebSessions, lanWebSetPassword, lanWebStatus } from "@/ipc/lanWeb";

vi.mock("@/ipc/lanWeb", () => ({
  lanWebStatus: vi.fn(), lanWebSessions: vi.fn(), lanWebConfigure: vi.fn(), lanWebFirewall: vi.fn(),
  lanWebProbePcNumber: vi.fn(), lanWebSetPassword: vi.fn(), lanWebEndSession: vi.fn(), lanWebClearLockout: vi.fn(),
}));

const snapshot = {
  status: { phase: "running", port: 8080, addresses: ["http://192.168.0.23:8080"], fallbackFrom: 80, error: null },
  settings: { enabled: true, pcNumber: 1, adapter: "Ethernet", allAdapters: false, customPort: null, instanceId: "id" },
  auth: { staff: { kind: "pin" as const, length: 6, changedAt: "2026-12-02T03:00:00Z" }, admin: null },
  adapters: [{ name: "Ethernet", address: "192.168.0.23" }], firewall: { state: "missing" as const }, peers: [], lockouts: [], audit: [{ ts: "2026-12-02T03:00:00Z", event: "server_started" }],
  urls: { primary: "http://acc-01.local:8080", ip: "http://192.168.0.23:8080" }, qr: {},
};

describe("Settings — LanWebTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lanWebStatus).mockResolvedValue(snapshot);
    vi.mocked(lanWebSessions).mockResolvedValue([{ id: "one", role: "staff", label: "Phone", expiresAt: new Date(Date.now() + (11 * 60 + 12) * 60_000).toISOString() }]);
  });

  it("shows adapter, firewall, QR access, password metadata and sessions", async () => {
    render(<LanWebTab />);
    await screen.findByText("로컬 웹 제어 서버");
    expect(screen.getByRole("combobox", { name: "PC 주소" })).toHaveValue("Ethernet");
    expect(screen.getByRole("button", { name: "방화벽 허용" })).toBeEnabled();
    expect(screen.getAllByRole("button", { name: "주소 복사" })).toHaveLength(2);
    expect(screen.getByText(/숫자 PIN 6자리/)).toBeInTheDocument();
    expect(screen.getByText(/Phone/)).toBeInTheDocument();
    // A 12-hour staff session counts down in hours, not as hundreds of minutes.
    expect(screen.getByText(/· \d{1,2}:\d{2}:\d{2}$/)).toBeInTheDocument();
    // The audit row is dated from the Rust entry's `ts` field.
    expect(screen.getByText(/^2026.*server_started$/)).toBeInTheDocument();
  });

  it("uses the segmented password dialog and only saves a valid matching PIN", async () => {
    render(<LanWebTab />);
    await screen.findByText("비밀번호 · 세션 유지");
    fireEvent.click(screen.getByRole("button", { name: "설정" }));
    fireEvent.change(screen.getByLabelText("새 비밀번호"), { target: { value: "1234" } });
    fireEvent.change(screen.getByLabelText("다시 입력"), { target: { value: "1234" } });
    const save = screen.getByRole("button", { name: "저장" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(lanWebSetPassword).toHaveBeenCalledWith("admin", "1234"));
  });

  it.each([
    ["Cancel", () => fireEvent.click(screen.getByRole("button", { name: "취소" }))],
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["an overlay click", () => fireEvent.click(screen.getByRole("dialog").previousElementSibling!)],
  ])("drops the typed password when the dialog is dismissed by %s", async (_, dismiss) => {
    render(<LanWebTab />);
    await screen.findByText("비밀번호 · 세션 유지");
    fireEvent.click(screen.getByRole("button", { name: "설정" }));
    fireEvent.change(screen.getByLabelText("새 비밀번호"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("다시 입력"), { target: { value: "123456" } });
    dismiss();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "변경" }));
    expect(screen.getByLabelText("새 비밀번호")).toHaveValue("");
    expect(screen.getByLabelText("다시 입력")).toHaveValue("");
    expect(screen.getByRole("button", { name: "저장" })).toBeDisabled();
  });

  it("persists the selected adapter", async () => {
    render(<LanWebTab />);
    const select = await screen.findByRole("combobox", { name: "PC 주소" });
    fireEvent.change(select, { target: { value: "all" } });
    await waitFor(() => expect(lanWebConfigure).toHaveBeenCalledWith(expect.objectContaining({ allAdapters: true })));
  });

  it("holds a typed custom port as a draft and configures once on Apply", async () => {
    render(<LanWebTab />);
    await screen.findByText("로컬 웹 제어 서버");
    const input = screen.getByRole("textbox", { name: "사용자 지정 포트" });
    const apply = screen.getByRole("button", { name: "적용" });
    expect(apply).toBeDisabled();
    for (const value of ["5", "50", "500", "5008", "50080"]) fireEvent.change(input, { target: { value } });
    expect(input).toHaveValue("50080");
    expect(lanWebConfigure).not.toHaveBeenCalled();
    fireEvent.click(apply);
    fireEvent.click(apply);
    await waitFor(() => expect(apply).not.toHaveAttribute("aria-busy"));
    expect(lanWebConfigure).toHaveBeenCalledTimes(1);
    expect(lanWebConfigure).toHaveBeenCalledWith({ ...snapshot.settings, customPort: 50080 });
  });

  it("disables Apply for a port the backend would refuse", async () => {
    render(<LanWebTab />);
    await screen.findByText("로컬 웹 제어 서버");
    const input = screen.getByRole("textbox", { name: "사용자 지정 포트" });
    const apply = screen.getByRole("button", { name: "적용" });
    for (const value of ["80", "1023", "8080", "48120", "48123", "65536", "5000.5", "5e3", "-5000", "abc"]) {
      fireEvent.change(input, { target: { value } });
      expect(apply, value).toBeDisabled();
      expect(input, value).toHaveAttribute("aria-invalid", "true");
    }
    for (const value of ["1024", "65535"]) {
      fireEvent.change(input, { target: { value } });
      expect(apply, value).toBeEnabled();
      expect(input, value).toHaveAttribute("aria-invalid", "false");
    }
  });

  it("sends null when a saved custom port is cleared and applied", async () => {
    const saved = { ...snapshot, settings: { ...snapshot.settings, customPort: 50080 } };
    vi.mocked(lanWebStatus).mockResolvedValue(saved as unknown as typeof snapshot);
    render(<LanWebTab />);
    const input = await screen.findByDisplayValue("50080");
    const apply = screen.getByRole("button", { name: "적용" });
    expect(apply).toBeDisabled();
    fireEvent.change(input, { target: { value: "" } });
    expect(lanWebConfigure).not.toHaveBeenCalled();
    fireEvent.click(apply);
    await waitFor(() => expect(lanWebConfigure).toHaveBeenCalledWith({ ...saved.settings, customPort: null }));
  });

  it("says the firewall state could not be read instead of calling the firewall off", async () => {
    const unread = { ...snapshot, firewall: { state: "unknown" as const, detail: "COM error" } };
    vi.mocked(lanWebStatus).mockResolvedValue(unread as unknown as typeof snapshot);
    render(<LanWebTab />);
    expect(await screen.findByText("방화벽 상태를 읽지 못했습니다.")).toBeInTheDocument();
    expect(screen.queryByText(ko.LanWeb_Firewall_Off)).not.toBeInTheDocument();
    expect([en, zh].map((table) => table.LanWeb_Firewall_Unknown)).toEqual(["Could not read the firewall status.", "无法读取防火墙状态。"]);
  });

  it("labels the unset-password button with a verb in ko/en/zh", () => {
    expect([ko, en, zh].map((table) => table.LanWeb_Password_Set)).toEqual(["설정", "Set", "设置"]);
  });

  it("has a status label in ko/en/zh for every phase the Rust service reports", () => {
    const service = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src-tauri/crates/acc-lan-web/src/service.rs"),
      "utf-8",
    );
    const phases = [...new Set([...service.matchAll(/phase(?::| =) "(\w+)"\.into\(\)/g)].map((m) => m[1]))];
    expect(phases.length).toBeGreaterThanOrEqual(8);
    // `running` has its own label with the port.
    const keys = phases.map((phase) => (phase === "running" ? "LanWeb_Status_Running" : `LanWeb_Status_${phase}`));
    for (const table of [ko, en, zh] as Record<string, string>[]) {
      expect(keys.filter((key) => !table[key])).toEqual([]);
    }
  });
});
