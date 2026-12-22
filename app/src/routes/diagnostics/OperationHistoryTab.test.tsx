import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/en.json";
import ko from "@/i18n/ko.json";
import zh from "@/i18n/zh.json";
import { opLogRecent, type OpLogEntry } from "@/ipc/opLog";
import { settingsOpenFolder } from "@/ipc/settings";
import { OperationHistoryTab } from "./OperationHistoryTab";

vi.mock("@/ipc/opLog", () => ({ opLogRecent: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: vi.fn() }));
vi.mock("@/ipc/settings", () => ({ settingsOpenFolder: vi.fn() }));

const recentMock = vi.mocked(opLogRecent);

function entry(over: Partial<OpLogEntry>): OpLogEntry {
  return {
    ts: "2026-12-22T01:31:04.112Z",
    local: "2026-12-22T10:31:04",
    op_id: "tk1-0001",
    actor: { kind: "desktop" },
    action: "power.on",
    targets: [12],
    params: {},
    outcome: "ok",
    ...over,
  };
}

const ENTRIES = [
  entry({
    op_id: "tk1-0002",
    actor: { kind: "lan_web", role: "admin", label: "휴대폰 ···17" },
    action: "scan.start",
    targets: [],
    params: { start: 1, end: 20, values: { nested: true } },
    outcome: "error",
    error_code: "relay_locked",
  }),
  entry({}),
];

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderTab() {
  render(<OperationHistoryTab />);
  await flush();
}

const rows = () => Array.from(document.querySelectorAll("tbody tr"), (row) => row.textContent ?? "");

describe("OperationHistoryTab", () => {
  beforeEach(() => {
    recentMock.mockReset().mockResolvedValue(ENTRIES);
    vi.mocked(writeText).mockReset().mockResolvedValue(undefined);
    vi.mocked(settingsOpenFolder).mockReset().mockResolvedValue(undefined);
  });

  it("lists the entries in the backend's order with actor, action, devices, result and id", async () => {
    await renderTab();

    expect(recentMock).toHaveBeenCalledWith({
      actor: undefined,
      device: undefined,
      errorsOnly: false,
    });
    const [first, second] = rows();
    for (const text of [
      "2026-12-22 10:31:04",
      "휴대폰 웹 · 관리자 · 휴대폰 ···17",
      "장치 검색",
      "start=1 · end=20",
      "실패",
      "relay_locked",
      "tk1-0002",
    ]) {
      expect(first).toContain(text);
    }
    expect(first).not.toContain("nested");
    for (const text of ["PC 화면", "전원 켜기", "#12", "성공", "tk1-0001"]) {
      expect(second).toContain(text);
    }
  });

  it("marks only a failed result with an icon badge, its code on the same line", async () => {
    recentMock.mockResolvedValue([...ENTRIES, entry({ op_id: "tk1-0003", outcome: "cancelled" })]);
    await renderTab();

    const badge = screen.getByText("실패");
    expect(badge).toHaveClass("rounded-full", "border");
    expect(badge.querySelector(".lucide-octagon-alert")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("relay_locked").parentElement).toBe(badge.parentElement);
    expect(badge.parentElement).toHaveClass("flex", "items-center");
    expect(document.querySelectorAll("tbody .lucide-octagon-alert")).toHaveLength(1);
    expect(screen.getByText("성공")).not.toHaveClass("rounded-full");
    expect(screen.getByText("취소")).not.toHaveClass("rounded-full");
  });

  it("centres every cell, and the operation id with its copy button", async () => {
    await renderTab();

    for (const cell of document.querySelectorAll("tbody td")) expect(cell).toHaveClass("align-middle");
    const line = screen.getByText("tk1-0002").parentElement;
    expect(line).toHaveClass("flex", "items-center");
    expect(line).toContainElement(screen.getByRole("button", { name: "작업 ID tk1-0002 복사" }));
  });

  it("names a reboot action", async () => {
    recentMock.mockResolvedValue([entry({ action: "power.reboot" })]);
    await renderTab();

    expect(rows()[0]).toContain("전원 재부팅");
  });

  it("shows an action it has no words for as it is written", async () => {
    recentMock.mockResolvedValue([entry({ action: "future.thing" })]);
    await renderTab();

    expect(rows()[0]).toContain("future.thing");
  });

  it("asks the backend for the chosen source, device and errors only", async () => {
    await renderTab();

    fireEvent.change(screen.getByLabelText("주체"), { target: { value: "scheduler" } });
    fireEvent.change(screen.getByLabelText("장치 번호"), { target: { value: "1a2" } });
    fireEvent.click(screen.getByRole("switch", { name: "실패만 보기" }));
    await flush();

    expect(recentMock).toHaveBeenLastCalledWith({
      actor: "scheduler",
      device: 12,
      errorsOnly: true,
    });
  });

  it("narrows the shown entries by the search text without asking again", async () => {
    await renderTab();
    const search = screen.getByLabelText("검색");

    fireEvent.change(search, { target: { value: "전원" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("tk1-0001");

    fireEvent.change(search, { target: { value: "TK1-0002" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("장치 검색");
    expect(recentMock).toHaveBeenCalledTimes(1);
  });

  it("offers to clear the filters when nothing matches", async () => {
    await renderTab();
    fireEvent.change(screen.getByLabelText("검색"), { target: { value: "no such thing" } });

    expect(screen.getByText("조건에 맞는 조작이 없습니다")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "필터 지우기" }));
    await flush();

    expect(rows()).toHaveLength(2);
  });

  it("says nothing is recorded yet when the history is empty", async () => {
    recentMock.mockResolvedValue([]);
    await renderTab();

    expect(screen.getByText("기록된 조작이 없습니다")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "필터 지우기" })).not.toBeInTheDocument();
  });

  it("reads again on 새로고침", async () => {
    recentMock.mockResolvedValueOnce([]);
    await renderTab();

    fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
    await flush();

    expect(recentMock).toHaveBeenCalledTimes(2);
    expect(rows()).toHaveLength(2);
  });

  it("keeps the newest filter's answer when an older one arrives late", async () => {
    let answerFirst: (value: OpLogEntry[]) => void = () => {};
    recentMock.mockReturnValueOnce(new Promise<OpLogEntry[]>((resolve) => (answerFirst = resolve)));
    recentMock.mockResolvedValueOnce([entry({ op_id: "tk1-0009" })]);
    await renderTab();
    fireEvent.click(screen.getByRole("switch", { name: "실패만 보기" }));
    await flush();

    await act(async () => answerFirst(ENTRIES));

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("tk1-0009");
  });

  it("says so when the history cannot be read", async () => {
    recentMock.mockRejectedValue(new Error("no backend"));
    await renderTab();

    expect(screen.getByRole("status")).toHaveTextContent("조작 이력을 불러오지 못했습니다.");
  });

  it("copies an operation id and opens the data folder", async () => {
    await renderTab();

    fireEvent.click(screen.getByRole("button", { name: "작업 ID tk1-0002 복사" }));
    fireEvent.click(screen.getByRole("button", { name: "데이터 폴더 열기" }));
    await flush();

    expect(writeText).toHaveBeenCalledWith("tk1-0002");
    expect(settingsOpenFolder).toHaveBeenCalledTimes(1);
  });
});

describe("operation history words", () => {
  it("has a name in every language for every action the backend can record", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    // diagnostics/ → routes/ → src/ → app/
    const rust = readFileSync(path.resolve(here, "../../../src-tauri/crates/acc-core/src/oplog.rs"), "utf8");
    const table = /actions! \{([\s\S]*?)\n\}/.exec(rust)![1];
    const actions = [...table.matchAll(/=> "([\w.]+)"/g)].map((match) => match[1]);
    expect(actions.length).toBeGreaterThan(80);

    for (const words of [ko, en, zh] as Record<string, string>[]) {
      expect(actions.filter((action) => !words[`OpHistory_Action.${action}`])).toEqual([]);
    }
  });
});
