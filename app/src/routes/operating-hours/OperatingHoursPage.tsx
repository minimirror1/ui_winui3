import { useEffect } from "react";
import { OPS_BATCH_PROGRESS_EVENT } from "@/ipc/events";
import type { OpsBatchProgressPayload } from "@/ipc/OpsBatchProgressPayload";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { leftSince, useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { CompareDialog } from "./CompareDialog";
import { DevicePane } from "./DevicePane";
import { ServerPane } from "./ServerPane";

/**
 * Port of `OperatingHoursSyncPage.xaml` — one card with the server pane (the edit column) and the
 * device pane side by side as its two columns, compare dialog mounted alongside. The header back button (`:69-71`) is intentionally omitted: its WinUI handler
 * was never wired (`docs/migration-status.md` row "운영시간 — 헤더 뒤로 버튼", `BLOCKED`), so there
 * is no behavior to port here, and the footer rail nav already gets users back to the dashboard.
 * The title/subtitle moved out (§A2) — the Setup tab bar already names the section, so this
 * component is the panes alone.
 *
 * Nothing on this page sends a schedule to a device by itself: opening it only *loads* the server
 * schedule, and a device is written only when the operator presses "이 장치에 보내기" or "전체 전송"
 * in `DevicePane` — which stay off until that load has succeeded (`selectCanSendToDevices`), so the
 * initial default rows are never what gets sent.
 */
export function OperatingHoursPage() {
  const hydrate = useOperatingHoursStore((state) => state.hydrate);
  const loadFromServer = useOperatingHoursStore((state) => state.loadFromServer);
  const reset = useOperatingHoursStore((state) => state.reset);

  useEffect(() => {
    // Left before hydrate resolved: `reset()` has run, so no load starts for a page that is gone.
    const left = leftSince();
    void hydrate().then(() => {
      if (!left()) void loadFromServer();
    });
    return () => reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only; store actions are stable
  }, []);

  useTauriEvent<OpsBatchProgressPayload>(OPS_BATCH_PROGRESS_EVENT, (payload) => {
    useOperatingHoursStore.getState().applyBatchProgress(payload);
  });

  return (
    <div className="mx-auto w-full max-w-7xl">
      {/* One card, two columns: the edit column takes what is left, the device column a fixed width beside it. Both
          panes share a neutral edge; the SERVER / DEVICE chips carry which side is which. */}
      <div className="grid grid-cols-1 rounded-lg border border-border bg-card shadow-surface lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_25.5rem]">
        <ServerPane />
        <DevicePane />
      </div>

      <CompareDialog />
    </div>
  );
}
