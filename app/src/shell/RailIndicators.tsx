import { cn } from "@/lib/cn";
import { useTrafficStore } from "@/stores/trafficStore";
import { useTrafficEvents } from "./useTrafficEvents";

/**
 * Serial / server traffic indicators. Port of `MainWindow.xaml:167-242` minus the 16ms
 * `DispatcherTimer` snapshot loop — `useTrafficStore` flips a flag per event and a CSS
 * `transition-colors` does the fade back to idle. Two stacks, matching WinUI: serial (RX above
 * TX, each its own 180ms `SerialTrafficIndicatorState.ActivityWindow`) and server (status/uplink/
 * downlink, driven by the already-debounced `BackendTrafficState` from the Rust side).
 */
export function RailIndicators() {
  useTrafficEvents();
  const serialRxActive = useTrafficStore((state) => state.serialRxActive);
  const serialTxActive = useTrafficStore((state) => state.serialTxActive);
  const serverOnline = useTrafficStore((state) => state.serverOnline);
  const serverUplinkActive = useTrafficStore((state) => state.serverUplinkActive);
  const serverDownlinkActive = useTrafficStore((state) => state.serverDownlinkActive);

  return (
    <div className="flex items-center justify-center gap-3 py-1 text-xs">
      <div className="flex flex-col items-center gap-2" title="Serial activity">
        <span>Serial</span>
        <Dot
          testId="traffic-dot-serial-rx"
          title="Serial RX"
          active={serialRxActive}
          activeColor="var(--traffic-rx-active)"
        />
        <Dot
          testId="traffic-dot-serial-tx"
          title="Serial TX"
          active={serialTxActive}
          activeColor="var(--traffic-tx-active)"
        />
      </div>
      <div className="flex flex-col items-center gap-1.5" title="Server activity">
        <span>Server</span>
        <Dot
          testId="traffic-dot-server-status"
          title="Server online"
          active={serverOnline}
          activeColor="var(--traffic-online)"
        />
        <Dot
          testId="traffic-dot-server-uplink"
          title="Server uplink"
          active={serverUplinkActive}
          activeColor="var(--traffic-tx-active)"
        />
        <Dot
          testId="traffic-dot-server-downlink"
          title="Server downlink"
          active={serverDownlinkActive}
          activeColor="var(--traffic-rx-active)"
        />
      </div>
    </div>
  );
}

function Dot({
  testId,
  title,
  active,
  activeColor,
}: {
  testId: string;
  title: string;
  active: boolean;
  activeColor: string;
}) {
  return (
    <span
      data-testid={testId}
      title={`${title}: ${active ? "active" : "idle"}`}
      className={cn("h-2 w-2 rounded-full transition-colors duration-300")}
      style={{ backgroundColor: active ? activeColor : "var(--traffic-idle)", opacity: active ? 1 : 0.45 }}
    />
  );
}
