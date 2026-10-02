import { cn } from "@/lib/cn";
import { useTrafficStore } from "@/stores/trafficStore";
import { useTrafficEvents } from "./useTrafficEvents";

/**
 * Serial / server traffic indicators. Port of `MainWindow.xaml:167-242` minus the 16ms
 * `DispatcherTimer` snapshot loop — `useTrafficStore` flips a flag per event and a CSS
 * `transition-colors` does the fade back to idle (`docs/migration-status.md` §5).
 */
export function RailIndicators() {
  useTrafficEvents();
  const serialActive = useTrafficStore((state) => state.serialActive);
  const serverActive = useTrafficStore((state) => state.serverActive);

  return (
    <div className="flex items-center justify-center gap-3 py-1 text-xs">
      <Dot label="Serial" active={serialActive} />
      <Dot label="Server" active={serverActive} />
    </div>
  );
}

function Dot({ label, active }: { label: string; active: boolean }) {
  return (
    <span
      className="flex items-center gap-1 opacity-70"
      title={`${label}: ${active ? "active" : "idle"}`}
    >
      <span
        className={cn(
          "h-2 w-2 rounded-full transition-colors duration-300",
          active ? "bg-[var(--conn-success-fg)]" : "bg-[hsl(var(--muted-foreground))]",
        )}
      />
    </span>
  );
}
