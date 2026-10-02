import type { DeviceDto } from "@/ipc/DeviceDto";
import { cn } from "@/lib/cn";
import { boolToColorBrush, motionStateBrush, powerStatusDangerBrush } from "@/lib/color";
import { intToPaddedId } from "@/lib/format";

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
  const motionColor = motionStateBrush(motionState);
  const isPlaying = motionState === "Playing" || motionState === "Paused";

  return (
    <div className="grid grid-cols-[4px_1fr] overflow-hidden rounded-lg">
      <span
        className="block"
        style={{ backgroundColor: boolToColorBrush(device?.isConnected ?? false) }}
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
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: motionColor }}
              aria-hidden="true"
            />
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
          <IndicatorRow label="Com" color={boolToColorBrush(device?.isConnected ?? false)} />
          <IndicatorRow label="Relay" color={powerStatusDangerBrush(device?.powerStatus)} />
          <IndicatorRow label="Play" active={isPlaying} />
        </div>
      </div>
    </div>
  );
}

function IndicatorRow({
  label,
  active,
  color,
}: {
  label: string;
  active?: boolean;
  color?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="w-10 text-[hsl(var(--muted-foreground))]">{label}</span>
      {color ? (
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      ) : (
        <span
          className={cn("h-2 w-2 rounded-full", active ? "bg-green-500" : "bg-[hsl(var(--border))]")}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
