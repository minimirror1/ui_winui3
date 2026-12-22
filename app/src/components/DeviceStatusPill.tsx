import type { ReactNode } from "react";
import { OctagonAlert, Pause, Play, WifiOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { TONE, type StatusTone } from "@/lib/statusTone";

/**
 * The device status word as a filled pill, so it cannot be read as part of the device name beside it
 * (dashboard cards, device detail header). Every non-neutral tone also carries an icon.
 */
export function DeviceStatusPill({
  tone,
  paused = false,
  className,
  children,
}: {
  tone: StatusTone;
  /** Paused shares the active tone with Playing; the icon tells them apart. */
  paused?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ActiveIcon = paused ? Pause : Play;
  return (
    <p
      data-testid="device-status-pill"
      className={cn(
        "flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-sm font-semibold",
        tone === "offline" && "text-muted-foreground",
        className,
      )}
      style={tone === "fault" ? { color: TONE.fault.text } : undefined}
    >
      {tone === "offline" && <WifiOff size={14} aria-hidden="true" className="shrink-0" />}
      {tone === "fault" && <OctagonAlert size={14} aria-hidden="true" className="shrink-0" />}
      {tone === "active" && (
        <ActiveIcon size={14} aria-hidden="true" className="shrink-0" style={{ color: TONE.active.fill }} />
      )}
      {children}
    </p>
  );
}
