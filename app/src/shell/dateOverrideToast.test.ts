import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import type { DateOverrideToast, ToastDevice, ToastItem } from "@/ipc/dateOverride";
import { CLOSED, open } from "@/test/dateOverrideFixtures";
import { dateOverrideToastMessage, dateOverrideToastTarget } from "./dateOverrideToast";

const t = i18n.getFixedT("ko") as (key: string, options?: Record<string, unknown>) => string;
const zone = { today: "2026-12-20", timeZoneId: "Asia/Seoul" };
const item = (overrides: Partial<ToastItem> = {}): ToastItem => ({
  overrideId: "party",
  title: "직원 행사 조기 마감",
  date: "2026-12-19",
  day: "SAT",
  value: open(630, 1320),
  deviceIds: [1, 2],
  ...overrides,
});
const device = (overrides: Partial<ToastDevice> = {}): ToastDevice => ({
  deviceId: 1,
  setOk: true,
  readOk: true,
  state: "verified",
  nextAttemptAt: null,
  ...overrides,
});
const toast = (overrides: Partial<DateOverrideToast> = {}): DateOverrideToast => ({
  kind: "startupRestore",
  variant: "success",
  items: [item()],
  devices: [device(), device({ deviceId: 6 })],
  total: 2,
  setOk: 2,
  readOk: 2,
  failed: 0,
  ...overrides,
});

describe("what the startup toast says", () => {
  it("names the override, the line and what it went back to, then both steps", () => {
    expect(dateOverrideToastMessage(toast(), zone, t)).toBe(
      "시작 시 자동 원복을 실행했습니다 — 12/19(토) 「직원 행사 조기 마감」이 끝나 토요일 줄을 주간 스케줄(10:30–22:00)로 되돌렸습니다." +
        " · 1단계 SET_OPERATE_TIME 응답 2/2 · 2단계 MT_SC.TXT 확인 2/2 · 실패 0",
    );
  });

  it("names the device that is still being retried", () => {
    const devices = [device(), device({ deviceId: 6, readOk: false, state: "retrying", nextAttemptAt: "2026-12-20T01:43:00Z" })];
    const message = dateOverrideToastMessage(toast({ variant: "warning", devices, readOk: 1 }), zone, t);
    expect(message).toContain("확인 1/2");
    expect(message).toContain("#06 재시도 중 · 다음 10:43");
  });

  it("does not claim it was done when no device confirmed it", () => {
    for (const kind of ["startupRestore", "startupApply"] as const) {
      const message = dateOverrideToastMessage(toast({ kind, variant: "error", setOk: 0, readOk: 0, failed: 2 }), zone, t);
      expect(message).toContain("아직 장치에서 확인하지 못했습니다");
      expect(message).not.toMatch(/되돌렸습니다|적용했습니다/);
      expect(message).toContain("실패 2");
    }
  });

  it("sums up several overrides, and covers a range of one override as one", () => {
    const two = [item(), item({ overrideId: "stock", title: "재고 조사" })];
    expect(dateOverrideToastMessage(toast({ items: two }), zone, t)).toContain("지난 예외 2건(직원 행사 조기 마감, 재고 조사)");
    const range = [item(), item({ date: "2026-12-18", day: "FRI" })];
    expect(dateOverrideToastMessage(toast({ items: range }), zone, t)).toContain("12/18(금) ~ 12/19(토)");
  });

  it("says what today's override sets", () => {
    const items = [item({ date: "2026-12-20", day: "SUN", value: CLOSED })];
    expect(dateOverrideToastMessage(toast({ kind: "startupApply", items }), zone, t)).toMatch(
      /^시작 시 오늘 예외를 적용했습니다 — 12\/20\(일\) 「직원 행사 조기 마감」 휴무/,
    );
  });

  it("reads without a snapshot, and for the kinds that carry no devices", () => {
    expect(dateOverrideToastMessage(toast(), null, t)).toContain("12/19(토)");
    const bare = { items: [], devices: [], total: 0, setOk: 0, readOk: 0, failed: 0 };
    expect(dateOverrideToastMessage(toast({ ...bare, kind: "externalMtScWrite" }), zone, t)).toContain("MT_SC.TXT");
    expect(dateOverrideToastMessage(toast({ ...bare, kind: "restoredFromServerCache" }), zone, t)).toContain("서버 캐시");
  });
});

it("details lead to the override, or to the weekly schedule when that is what is missing", () => {
  expect(dateOverrideToastTarget(toast())).toBe("/setup/hours?view=overrides&override=party");
  expect(dateOverrideToastTarget(toast({ kind: "externalMtScWrite", items: [] }))).toBe("/setup/hours?view=overrides");
  expect(dateOverrideToastTarget(toast({ kind: "restoredFromServerCache" }))).toBe("/setup/hours?view=weekly");
});
