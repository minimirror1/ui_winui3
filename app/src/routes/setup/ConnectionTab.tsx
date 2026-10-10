import { AdvancedSection } from "@/routes/settings/AdvancedSection";
import { ConnectionSection } from "@/routes/settings/ConnectionSection";
import { ScanRangeField } from "@/routes/settings/ScanRangeField";
import { SavedListCard } from "./SavedListCard";

/** `/setup/connection` — port/baud/auto-connect, the dashboard scan range, the saved device
 * list's entry point, and the 고급 fold (§A2). */
export function ConnectionTab() {
  return (
    <div className="max-w-2xl space-y-6">
      <ConnectionSection />
      <ScanRangeField />
      <SavedListCard />
      <AdvancedSection />
    </div>
  );
}
