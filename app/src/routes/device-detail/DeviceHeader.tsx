import type { DeviceDto } from "@/ipc/DeviceDto";
import { cn } from "@/lib/cn";
import { intToPaddedId } from "@/lib/format";

/** `MotionStateToBrushConverter` — green while running, muted otherwise. */
const MOTION_STATE_COLOR: Record<string, string> = {
  Playing: "bg-green-500",
  Paused: "bg-green-500",
  Stopped: "bg-[hsl(var(--muted-foreground))]",
  Idle: "bg-[hsl(var(--border))]",
};

/**
 * Port of `DeviceDetailPage.xaml`'s header: connection accent bar, back button, padded id, name,
 * motion-state pill, `Addr`, and the Com/Relay/Play status-dot panel
 * (`DeviceDetailViewModel.SelectedDeviceAddress`).
 */
export function DeviceHeader({
  device,
  onBack,
}: {
  device: DeviceDto | null;
  onBack: () => void;
}) {
  const motionState = device?.motionState ?? "Idle";
  const motionColor = MOTION_STATE_COLOR[motionState] ?? MOTION_STATE_COLOR.Idle;
  const isPlaying = motionState === "Playing" || motionState === "Paused";

  return (
    <div className="grid grid-cols-[4px_1fr] overflow-hidden rounded-lg">
      <span
        className={cn("block", device?.isConnected ? "bg-green-500" : "bg-[hsl(var(--border))]")}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[hsl(var(--card))] px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="rounded-md p-2 hover:bg-[hsl(var(--muted))]"
          >
            ←
          </button>
          <span className="text-2xl font-semibold leading-none">
            {intToPaddedId(device?.id ?? 0)}
          </span>
          <span className="text-xl font-semibold">{device?.name || "—"}</span>
          <span className="flex items-center gap-1.5 rounded-full bg-[hsl(var(--muted))] px-2.5 py-1 text-xs">
            <span className={cn("h-1.5 w-1.5 rounded-full", motionColor)} aria-hidden="true" />
            {motionState}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
          <span>Addr</span>
          <span className="font-semibold text-[hsl(var(--foreground))]">
            {device?.addressHex ?? "—"}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-2 text-[11px]">
          <IndicatorRow label="Com" active={device?.isConnected ?? false} />
          <IndicatorRow label="Relay" active={device?.powerStatus === "ON"} />
          <IndicatorRow label="Play" active={isPlaying} />
        </div>
      </div>
    </div>
  );
}

function IndicatorRow({ label, active }: { label: string; active: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="w-10 text-[hsl(var(--muted-foreground))]">{label}</span>
      <span
        className={cn("h-2 w-2 rounded-full", active ? "bg-green-500" : "bg-[hsl(var(--border))]")}
        aria-hidden="true"
      />
    </div>
  );
}
