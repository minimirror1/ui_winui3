import { cn } from "@/lib/cn";
import { daySpans, diffSpans, isInvalidDay, type OpsDayHours } from "./diff";

const DAY_MINUTES = 1440;

/** The hours the timeline marks (dotted lines in rows, numbers in the header): every six. */
export const OPS_TIMELINE_TICKS = [0, 6, 12, 18, 24] as const;

/** A `[start, end)` minute span as the CSS `left`/`width` of a piece of a 0–24h track. */
function spanStyle([start, end]: [number, number]) {
  return { left: `${(start / DAY_MINUTES) * 100}%`, width: `${((end - start) / DAY_MINUTES) * 100}%` };
}

/**
 * One day of the weekly timeline (edit column, wide enough only): a 0–24h track with the on-screen hours as a bar
 * (warning-coloured when the hours are invalid — two pieces for an overnight day — none for a closed one), the device's stored hours as a thin line
 * under it, and the stretches where the two disagree drawn over that line in the diff colour. `device` is `null`
 * until the device has been read. Hidden from assistive tech: the same values are in the row's inputs and the device
 * column beside it. `override`: a date override owns the day, so a difference is meant and takes its blue.
 */
export function DayTimeline({
  server,
  device,
  override = false,
}: {
  server: OpsDayHours;
  device: OpsDayHours | null;
  override?: boolean;
}) {
  const serverSpans = daySpans(server.openMinutes, server.closeMinutes, server.isClosed);
  const deviceSpans = device ? daySpans(device.openMinutes, device.closeMinutes, device.isClosed) : [];
  const differing = device ? diffSpans(serverSpans, deviceSpans) : [];
  const invalid = isInvalidDay(server);

  return (
    <div aria-hidden="true" className="relative h-5">
      <div className="absolute inset-x-0 top-0 h-3 rounded-sm bg-muted" />
      {OPS_TIMELINE_TICKS.slice(1, -1).map((hour) => (
        <div
          key={hour}
          className="absolute inset-y-0 border-l border-dashed border-border"
          style={{ left: `${(hour / 24) * 100}%` }}
        />
      ))}
      {serverSpans.map((span) => (
        <div
          key={`server-${span[0]}`}
          className={cn(
            "absolute top-0 h-3 rounded-sm",
            invalid ? "bg-[var(--ops-diff)]" : "bg-[var(--ops-server-accent)]",
          )}
          style={spanStyle(span)}
        />
      ))}
      {deviceSpans.map((span) => (
        <div
          key={`device-${span[0]}`}
          className="absolute bottom-0 h-[3px] rounded-full bg-[var(--ops-device-accent)]"
          style={spanStyle(span)}
        />
      ))}
      {differing.map((span) => (
        <div
          key={`diff-${span[0]}`}
          className={cn(
            "absolute bottom-0 h-[3px] rounded-full",
            override ? "bg-[var(--ops-override)]" : "bg-[var(--ops-diff)]",
          )}
          style={spanStyle(span)}
        />
      ))}
    </div>
  );
}
