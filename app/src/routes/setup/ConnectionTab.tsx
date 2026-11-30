import { ConnectionSection } from "@/routes/settings/ConnectionSection";
import { ScanRangeField } from "@/routes/settings/ScanRangeField";
import { SavedListCard } from "./SavedListCard";

/** `/setup/connection` — port/baud/auto-connect, the dashboard scan range, and the saved device
 * list's entry point. The 고급 fold moved to the Diagnostics page (§A3). */
export function ConnectionTab() {
  return (
    // Two columns from xl (the 1280 window): the connection card beside the scan range + saved list; one column below.
    <div className="grid max-w-6xl grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <ConnectionSection />
      <div className="space-y-6">
        <ScanRangeField />
        <SavedListCard />
      </div>
    </div>
  );
}
