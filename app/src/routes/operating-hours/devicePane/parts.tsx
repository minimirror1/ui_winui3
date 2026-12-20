import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { deviceIdText } from "./model";

/** A device value; one that differs from the edit column is marked with a `≠` in the diff color (as a chip with the
 * badge text color, so it reads in both themes) — in the override color when a date override means it to differ. The value keeps a node of its
 * own so it reads (and is found) as the bare time. */
export function DeviceValue({
  diff,
  override = false,
  className,
  children,
}: {
  diff: boolean;
  override?: boolean;
  className?: string;
  children: string;
}) {
  return (
    <span className={cn(className, diff && "font-semibold")}>
      {diff && (
        <span
          aria-hidden="true"
          className={cn(
            "mr-1 rounded-sm px-0.5",
            override
              ? "bg-[var(--ops-override-subtle)] text-[var(--ops-override)]"
              : "bg-[var(--ops-diff)] text-[var(--ops-status-badge-fg)]",
          )}
        >
          ≠
        </span>
      )}
      <span>{children}</span>
    </span>
  );
}

/**
 * A device ID chip under the bar — pressing it selects that device, which reads it (GET only). `mark` is
 * decoration; `statusLabel` is the hover text, and what a screen reader hears after the ID unless `hideStatus`
 * (when the line around the chips already says it).
 */
export function DeviceChip({
  deviceId,
  mark,
  color,
  statusLabel,
  hideStatus = false,
  disabled,
  onSelect,
}: {
  deviceId: number;
  mark: string;
  color: string;
  statusLabel: string;
  hideStatus?: boolean;
  disabled: boolean;
  onSelect: (deviceId: number) => void;
}) {
  return (
    <Button
      variant="outline"
      size="xs"
      title={statusLabel}
      disabled={disabled}
      onClick={() => onSelect(deviceId)}
      className="gap-1 bg-background font-mono"
    >
      {deviceIdText(deviceId)}
      <span aria-hidden="true" className="font-semibold" style={{ color }}>
        {mark}
      </span>
      {!hideStatus && <span className="sr-only">{statusLabel}</span>}
    </Button>
  );
}
