import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { overrideConflicts } from "@/stores/operatingHours/overrideMerge";
import { makeOverride, makeSnapshot } from "@/test/dateOverrideFixtures";
import { OverrideConflictDialog } from "./OverrideConflictDialog";

const KEEP = /^주간 기준만 갱신하고 날짜별 예외는 유지/;
const OVERWRITE = /^서버 주간 스케줄로 덮어쓰고/;
const SEND = "선택한 방식으로 보내기";

const snapshot = makeSnapshot({
  overrides: [
    makeOverride(),
    makeOverride({
      id: "market",
      title: "마켓 특별 영업",
      kind: { type: "hours", openMinutes: 720, closeMinutes: 1080 },
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
      scope: { type: "include", deviceIds: [1] },
    }),
  ],
});

function show(target: "one" | "all", deviceIds: number[]) {
  const onChoose = vi.fn();
  const onCancel = vi.fn();
  render(
    <OverrideConflictDialog
      conflict={{ target, deviceIds, devices: overrideConflicts(snapshot, deviceIds) }}
      onChoose={onChoose}
      onCancel={onCancel}
    />,
  );
  return { onChoose, onCancel, dialog: within(screen.getByRole("dialog")) };
}

afterEach(() => vi.restoreAllMocks());

describe("which schedule a send applies to a device under a date override", () => {
  it("starts on keeping the overrides, focused, and answers with it", () => {
    const { onChoose, dialog } = show("one", [1]);
    const keep = dialog.getByRole("radio", { name: KEEP });
    expect(keep).toBeChecked();
    expect(keep).toHaveFocus();
    fireEvent.click(dialog.getByRole("button", { name: SEND }));
    expect(onChoose.mock.calls).toEqual([["keepOverrides"]]);
  });

  it("answers with overwriting once that is picked", () => {
    const { onChoose, dialog } = show("one", [1]);
    fireEvent.click(dialog.getByRole("radio", { name: OVERWRITE }));
    expect(onChoose).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: SEND }));
    expect(onChoose.mock.calls).toEqual([["overwriteExclude"]]);
  });

  it("Esc and 취소 only cancel", () => {
    const { onChoose, onCancel, dialog } = show("one", [1]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.click(dialog.getByRole("button", { name: "취소" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("lists the day, the override and its value, and says which days get what", () => {
    const { dialog } = show("one", [1]);
    expect(dialog.getByText("장치에 날짜별 예외가 적용 중입니다")).toBeInTheDocument();
    const rows = dialog.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual(["금 12/25크리스마스 임시 휴무휴무", "일 12/20마켓 특별 영업12:00–18:00"]);
    expect(dialog.getByRole("radio", { name: KEEP })).toHaveAccessibleDescription(
      /예외가 없는 요일\(월·화·수·목·토\).*금·일요일 줄은 예외 값을 그대로/,
    );
    expect(dialog.getByRole("radio", { name: OVERWRITE })).toHaveAccessibleDescription(/위 예외 2건에서 제외/);
  });

  it("for a send to all, says how many devices are in question and what the rest get", () => {
    const { dialog } = show("all", [1, 2, 3, 4, 5]);
    expect(dialog.getByText("장치 3대에 날짜별 예외가 적용 중입니다")).toBeInTheDocument();
    expect(dialog.getByText(/나머지 2대는 서버 주간 스케줄을 그대로 받습니다/)).toBeInTheDocument();
    const device = dialog.getByRole("button", { name: /#01 .* 2건/ });
    expect(dialog.queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.click(device);
    expect(dialog.getAllByRole("listitem")).toHaveLength(2);
  });
});
