import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { OPS_BATCH_PROGRESS_EVENT } from "@/ipc/events";
import type { OpsBatchProgressPayload } from "@/ipc/OpsBatchProgressPayload";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { CompareDialog } from "./CompareDialog";
import { DevicePane } from "./DevicePane";
import { ServerPane } from "./ServerPane";

/**
 * Port of `OperatingHoursSyncPage.xaml` — server pane + device pane side by side, compare dialog
 * mounted alongside. The header back button (`:69-71`) is intentionally omitted: its WinUI handler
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
    void hydrate().then(() => loadFromServer());
    return () => reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unlisten = listen<OpsBatchProgressPayload>(OPS_BATCH_PROGRESS_EVENT, (event) => {
      useOperatingHoursStore.getState().applyBatchProgress(event.payload);
    }).catch(() => undefined);

    return () => {
      void unlisten.then((fn) => fn?.());
    };
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ServerPane />
        <DevicePane />
      </div>

      <CompareDialog />
    </div>
  );
}
