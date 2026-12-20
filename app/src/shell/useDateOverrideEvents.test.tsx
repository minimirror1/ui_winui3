import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { listen } from "@tauri-apps/api/event";
import { dateOverrideList, type DateOverrideToast } from "@/ipc/dateOverride";
import { DATE_OVERRIDE_STATE_EVENT, DATE_OVERRIDE_TOAST_EVENT } from "@/ipc/events";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useToastStore } from "@/stores/toastStore";
import { makeSnapshot } from "@/test/dateOverrideFixtures";
import { useNavigationRequestStore } from "./navigationRequest";
import { useDateOverrideEvents } from "./useDateOverrideEvents";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@/ipc/dateOverride", () => ({ dateOverrideList: vi.fn() }));

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const emit = (event: string, payload: unknown) => act(() => handlers.get(event)?.({ payload }));

const TOAST: DateOverrideToast = {
  kind: "startupRestore",
  variant: "warning",
  items: [
    {
      overrideId: "party",
      title: "행사",
      date: "2026-12-19",
      day: "SAT",
      value: { closed: false, openMinutes: 630, closeMinutes: 1320 },
      deviceIds: [1, 2],
    },
  ],
  devices: [],
  total: 2,
  setOk: 2,
  readOk: 1,
  failed: 0,
};

beforeEach(async () => {
  handlers.clear();
  useToastStore.setState({ toasts: [] });
  useDateOverrideStore.setState({ snapshot: null });
  vi.mocked(listen).mockImplementation((event, handler) => {
    handlers.set(event, handler as never);
    return Promise.resolve(() => undefined);
  });
  vi.mocked(dateOverrideList).mockResolvedValue(makeSnapshot({ today: "2026-12-19" }));
  renderHook(() => useDateOverrideEvents());
  await act(async () => undefined);
});

it("loads the first snapshot and follows the worker's", () => {
  expect(useDateOverrideStore.getState().snapshot?.today).toBe("2026-12-19");
  emit(DATE_OVERRIDE_STATE_EVENT, makeSnapshot());
  expect(useDateOverrideStore.getState().snapshot?.today).toBe("2026-12-20");
});

it("keeps a restore that is not finished on screen, and leads to the override", () => {
  emit(DATE_OVERRIDE_TOAST_EVENT, TOAST);
  const [toast] = useToastStore.getState().toasts;
  expect(toast).toMatchObject({ variant: "warning", persistent: true, action: { label: "자세히 보기" } });
  toast.action?.onClick();
  expect(useNavigationRequestStore.getState().request?.to).toBe("/setup/hours?view=overrides&override=party");
});

it("lets one that went well go by itself", () => {
  emit(DATE_OVERRIDE_TOAST_EVENT, { ...TOAST, variant: "success", readOk: 2 });
  expect(useToastStore.getState().toasts[0]).toMatchObject({ variant: "success", persistent: false });
});
