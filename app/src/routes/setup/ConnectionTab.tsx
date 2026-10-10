import { ConnectionSection } from "@/routes/settings/ConnectionSection";
import { ScanRangeField } from "@/routes/settings/ScanRangeField";
import { SavedListCard } from "./SavedListCard";

/** `/setup/connection` — port/baud/auto-connect, the dashboard scan range, and the saved device
 * list's entry point. The 고급 fold moved to the Diagnostics page (§A3). */
export function ConnectionTab() {
  return (
    <div className="max-w-2xl space-y-6">
      <ConnectionSection />
      <ScanRangeField />
      <SavedListCard />
    </div>
  );
}
