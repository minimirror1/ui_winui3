import { ANNOUNCER_ATTR, useAnnouncerStore } from "./announcer";

/**
 * The shell's single visually hidden polite live region (mounted once in `AppShell`). Status-bar
 * surfaces — connection panel trigger, server chip, time-sync badge, motion indicator — have no
 * live regions of their own; their changes are read out here via `announce()`.
 */
export function StatusAnnouncer() {
  const message = useAnnouncerStore((state) => state.message);
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" {...{ [ANNOUNCER_ATTR]: "" }}>
      {message}
    </div>
  );
}
