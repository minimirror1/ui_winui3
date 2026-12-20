import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  dateOverrideDelete,
  dateOverrideGetAudit,
  dateOverrideReconcileNow,
  dateOverrideReincludeDevice,
  dateOverrideRetryDevice,
  dateOverrideRetryFailed,
  dateOverrideSetEnabled,
  dateOverrideUpsert,
  type DateOverrideSnapshot,
} from "@/ipc/dateOverride";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useToastStore } from "@/stores/toastStore";
import { makeJob, makeOverride, makeSnapshot } from "@/test/dateOverrideFixtures";
import { DateOverrideTab } from "./DateOverrideTab";

vi.mock("@/ipc/dateOverride", () => ({
  dateOverrideList: vi.fn(),
  dateOverrideUpsert: vi.fn(),
  dateOverrideDelete: vi.fn(),
  dateOverrideSetEnabled: vi.fn(),
  dateOverrideReincludeDevice: vi.fn(),
  dateOverrideRetryFailed: vi.fn(),
  dateOverrideRetryDevice: vi.fn(),
  dateOverrideReconcileNow: vi.fn(),
  dateOverrideResolveConflict: vi.fn(),
  dateOverrideGetAudit: vi.fn(),
}));

const DONE = { id: "xmas", error: null };

function show(snapshot: DateOverrideSnapshot | null, focusedId: string | null = null) {
  useDateOverrideStore.setState({ snapshot });
  return render(<DateOverrideTab focusedId={focusedId} />);
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(button(name));
  });
};
const row = (name = /크리스마스/) => within(screen.getByRole("listitem", { name }));

/** One override where #02 is being retried and #03 has failed. */
const troubled = makeSnapshot({
  overrides: [makeOverride()],
  unconverged: [2, 3],
  jobs: [
    makeJob({
      deviceId: 2,
      state: "retrying",
      attempt: 2,
      nextAttemptAt: "2026-12-20T01:43:10Z",
      lastSet: { ok: true, checksum: 1, message: "OK", rttMs: 10, at: "2026-12-20T01:31:40Z" },
      lastReadback: { ok: true, matched: false, mismatchDays: ["FRI"], message: "Mismatch: FRI", at: "2026-12-20T01:31:42Z" },
    }),
    makeJob({
      deviceId: 3,
      state: "failed",
      attempt: 3,
      nextAttemptAt: "2026-12-20T01:47:00Z",
      lastSet: { ok: false, checksum: 0, message: "No response from device.", rttMs: 0, at: "2026-12-20T01:32:00Z" },
    }),
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.setState({ toasts: [] });
  for (const edit of [dateOverrideUpsert, dateOverrideDelete, dateOverrideSetEnabled, dateOverrideReincludeDevice]) {
    vi.mocked(edit as typeof dateOverrideDelete).mockResolvedValue(DONE);
  }
  vi.mocked(dateOverrideRetryFailed).mockResolvedValue([3]);
  vi.mocked(dateOverrideRetryDevice).mockResolvedValue(true);
  vi.mocked(dateOverrideReconcileNow).mockResolvedValue(undefined);
  vi.mocked(dateOverrideGetAudit).mockResolvedValue([]);
});

describe("the list", () => {
  it("waits for the worker, then says when there is nothing", () => {
    show(null);
    expect(screen.getByRole("status")).toHaveTextContent("불러오는 중");
    act(() => useDateOverrideStore.setState({ snapshot: makeSnapshot() }));
    expect(screen.getByRole("heading", { name: "등록된 날짜별 예외가 없습니다" })).toBeInTheDocument();
  });

  it("shows an applied override in one line, with its devices folded away", () => {
    show(makeSnapshot({ overrides: [makeOverride()] }));
    expect(row().getByText("적용됨 · MT_SC 확인 완료 3/3")).toBeInTheDocument();
    expect(row().getByText(/원복 12\/26\(토\) 00:05 이후 자동/)).toBeInTheDocument();
    expect(row().queryByRole("table")).not.toBeInTheDocument();
  });

  it("opens the devices by itself when one failed, with both steps of each", () => {
    show(troubled);
    expect(row().getByText("부분 적용 · 확인 실패 1")).toBeInTheDocument();
    expect(row().getByText(/적용 확인 1\/3 · 재시도 중 1 · 실패 1/)).toBeInTheDocument();
    const [, first, second, third] = row().getAllByRole("row").map((line) => line.textContent);
    expect(first).toMatch(/#01.*일치 · 12\/19\(토\) 09:30:14.*적용됨 · MT_SC 확인 완료/);
    expect(second).toMatch(/#02.*OK · 10:31:40.*불일치 · 금.*재시도 중 \(2\/3\).*10:43 자동/);
    expect(third).toMatch(/#03.*응답 없음 ×3.*1단계에서 중단.*확인 실패 · 재시도 필요.*10:47 자동/);
  });

  it("retries the failed ones, or one device", async () => {
    show(troubled);
    await press("실패 장치만 재시도");
    expect(dateOverrideRetryFailed).toHaveBeenCalledTimes(1);
    await press(/#03 .* 다시 전송/);
    expect(dateOverrideRetryDevice).toHaveBeenCalledWith(3);
  });

  it("folds and unfolds the devices", async () => {
    show(troubled);
    await press("장치 상태 접기");
    expect(row().queryByRole("table")).not.toBeInTheDocument();
    await press("장치 상태 펼치기");
    expect(row().getByRole("table")).toBeInTheDocument();
  });

  it("opens the override a toast's details asked for", () => {
    show(makeSnapshot({ overrides: [makeOverride()] }), "xmas");
    expect(row().getByRole("table")).toBeInTheDocument();
  });

  it("says why a device without a baseline is on hold, and what to do", () => {
    show(makeSnapshot({ overrides: [makeOverride()], unknown: [1, 2, 3] }));
    expect(row().getByText("주간 기준 없음 · 적용 보류")).toBeInTheDocument();
    expect(row().getByText(/#01, #02, #03에는 주간 기준이 없어 적용을 보류합니다/)).toBeInTheDocument();
  });

  it("takes a device back in that a manual send took out", async () => {
    const override = makeOverride({ conflictExclusions: [{ deviceId: 1, at: "2026-12-20T01:50:00Z", actor: "x" }] });
    show(makeSnapshot({ overrides: [override] }));
    expect(row().getByText(/예외에서 제외됨 \(수동 전송 10:50\)/)).toBeInTheDocument();
    await press(/#01 다시 포함/);
    expect(dateOverrideReincludeDevice).toHaveBeenCalledWith("xmas", 1);
  });

  it("says when background tasks are off, and that a file was set aside", () => {
    show(makeSnapshot({ workerRunning: false, storageWarning: "parse error" }));
    expect(screen.getByText(/백그라운드 작업이 꺼져 있어/)).toBeInTheDocument();
    expect(screen.getByText(/파일을 읽지 못해 따로 보관했습니다/)).toBeInTheDocument();
    expect(button("지금 다시 확인")).toBeDisabled();
  });

  it("looks again at once when asked", async () => {
    show(troubled);
    await press("지금 다시 확인");
    expect(dateOverrideReconcileNow).toHaveBeenCalledTimes(1);
  });
});

describe("the row menu", () => {
  const choose = async (name: string) => {
    await press(/「크리스마스 임시 휴무」 메뉴/);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name }));
    });
  };

  it("deletes only after saying how many devices go back now", async () => {
    show(makeSnapshot({ overrides: [makeOverride()] }));
    await choose("삭제");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/장치 3대의 금요일 줄을 지금 주간 기준으로 되돌립니다/)).toBeInTheDocument();
    expect(dateOverrideDelete).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "삭제" }));
    });
    expect(dateOverrideDelete).toHaveBeenCalledWith("xmas");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("does not speak of restoring when nothing was written", async () => {
    show(makeSnapshot({ overrides: [makeOverride({ dateFrom: "2027-01-20", dateTo: "2027-01-20" })] }));
    await choose("삭제");
    expect(within(screen.getByRole("dialog")).getByText(/아직 장치에 적용되지 않았습니다/)).toBeInTheDocument();
  });

  it("switches it off, and reports a refusal", async () => {
    vi.mocked(dateOverrideSetEnabled).mockResolvedValue({ id: null, error: { code: "notFound" } });
    show(makeSnapshot({ overrides: [makeOverride()] }));
    await choose("비활성");
    expect(dateOverrideSetEnabled).toHaveBeenCalledWith("xmas", false);
    expect(useToastStore.getState().toasts).toMatchObject([{ variant: "error", message: "이 예외는 이미 삭제되었습니다." }]);
  });

  it("shows only this override's history", async () => {
    const entry = { ts: "2026-12-19T00:30:12Z", local: "2026-12-19T09:30:12", actor: "scheduler" };
    vi.mocked(dateOverrideGetAudit).mockResolvedValue([
      { ...entry, event: "job.set_response", device_id: 1, override_ids: ["xmas"], message: "OK" },
      { ...entry, event: "job.failed", device_id: 2, override_ids: ["other"] },
    ]);
    show(makeSnapshot({ overrides: [makeOverride()] }));
    await choose("이력 보기");
    const rows = within(screen.getByRole("dialog")).getAllByRole("row");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent("12/19 09:30:12#01SET_OPERATE_TIME 응답OKscheduler");
  });
});

describe("adding and editing", () => {
  const dialog = () => within(screen.getByRole("dialog"));
  const pressIn = async (name: string) => {
    await act(async () => {
      fireEvent.click(dialog().getByRole("button", { name }));
    });
  };
  const add = async (snapshot = makeSnapshot()) => {
    show(snapshot);
    await press("예외 추가");
  };

  it("adds today as a closed day on every device, and says it applies now", async () => {
    await add();
    expect(dialog().getByText(/오늘 날짜입니다.*일요일 줄을 휴무/)).toBeInTheDocument();
    expect(dialog().getByRole("radio", { name: "전체 장치 (이 PC에 연결된 3대)" })).toBeChecked();
    fireEvent.change(dialog().getByLabelText("메모"), { target: { value: "  임시 휴무 " } });
    await pressIn("등록하고 지금 적용");
    expect(dateOverrideUpsert).toHaveBeenCalledWith({
      id: null,
      title: "임시 휴무",
      kind: { type: "closed" },
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
      scope: { type: "all" },
      enabled: true,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks for hours that open before they close", async () => {
    await add();
    fireEvent.click(dialog().getByRole("radio", { name: "시간 변경" }));
    expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
    await pressIn("등록하고 지금 적용");
    expect(dialog().getByRole("alert")).toHaveTextContent("오픈 시간은 마감 시간보다 빨라야");
    expect(dateOverrideUpsert).not.toHaveBeenCalled();

    fireEvent.change(dialog().getByLabelText("오픈"), { target: { value: "18:00" } });
    fireEvent.change(dialog().getByLabelText("마감"), { target: { value: "12:00" } });
    expect(dialog().getByRole("button", { name: "등록하고 지금 적용" })).toBeDisabled();
    fireEvent.change(dialog().getByLabelText("오픈"), { target: { value: "10:00" } });
    await pressIn("등록하고 지금 적용");
    expect(vi.mocked(dateOverrideUpsert).mock.calls[0][0].kind).toEqual({
      type: "hours",
      openMinutes: 600,
      closeMinutes: 720,
    });
  });

  it("for a later date only registers, and says from when it applies", async () => {
    await add();
    fireEvent.change(dialog().getByLabelText("시작 날짜"), { target: { value: "2027-01-01" } });
    expect(dialog().getByLabelText("종료 날짜")).toHaveValue("2027-01-01");
    expect(dialog().getByText("12/26(토) 00:05부터 자동 적용")).toBeInTheDocument();
    expect(dialog().queryByText(/오늘 날짜입니다/)).not.toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "등록" })).toBeEnabled();
  });

  it("the quick picks set both dates", async () => {
    await add(makeSnapshot({ today: "2026-12-17" }));
    fireEvent.click(dialog().getByRole("button", { name: "이번 주말" }));
    expect(dialog().getByLabelText("시작 날짜")).toHaveValue("2026-12-19");
    expect(dialog().getByLabelText("종료 날짜")).toHaveValue("2026-12-20");
  });

  it("leaves unchecked devices out, and needs one", async () => {
    await add();
    fireEvent.click(dialog().getByRole("radio", { name: "특정 장치 선택 · 제외" }));
    fireEvent.click(dialog().getByRole("checkbox", { name: /#02/ }));
    expect(dialog().getByText("2대 선택 · #02 제외")).toBeInTheDocument();
    await pressIn("등록하고 지금 적용");
    expect(vi.mocked(dateOverrideUpsert).mock.calls[0][0].scope).toEqual({ type: "include", deviceIds: [1, 3] });
  });

  it("refuses a date that is taken, naming the override", async () => {
    await add(makeSnapshot({ overrides: [makeOverride()] }));
    fireEvent.change(dialog().getByLabelText("시작 날짜"), { target: { value: "2026-12-25" } });
    expect(dialog().getByRole("alert")).toHaveTextContent(
      "이미 같은 날짜에 등록된 예외가 있습니다: 「크리스마스 임시 휴무」. 기존 예외를 수정하십시오.",
    );
    expect(dialog().getByRole("button", { name: "등록하고 지금 적용" })).toBeDisabled();
  });

  it("stays open with the reason when the engine refuses", async () => {
    vi.mocked(dateOverrideUpsert).mockResolvedValue({ id: null, error: { code: "storage", message: "disk full" } });
    await add();
    await pressIn("등록하고 지금 적용");
    expect(dialog().getByRole("alert")).toHaveTextContent("disk full");
  });

  it("edits what is there, keeping its id and whether it is on", async () => {
    show(makeSnapshot({ overrides: [makeOverride({ enabled: false })] }));
    await press(/메뉴/);
    fireEvent.click(screen.getByRole("menuitem", { name: "수정" }));
    expect(dialog().getByLabelText("메모")).toHaveValue("크리스마스 임시 휴무");
    await pressIn("등록");
    expect(dateOverrideUpsert).toHaveBeenCalledWith(expect.objectContaining({ id: "xmas", enabled: false }));
  });
});
