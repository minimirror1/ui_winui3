import OperatingHoursRoute from "@/routes/operating-hours";
import { AutosyncCountdownBadge } from "@/routes/operating-hours/AutosyncCountdownBadge";

/** `/setup/hours` — the Operating Hours page, with its countdown badge moved to the top-right now
 * that the page's own title row is gone (§A2). */
export function HoursTab() {
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex justify-end">
        <AutosyncCountdownBadge />
      </div>
      <OperatingHoursRoute />
    </div>
  );
}
