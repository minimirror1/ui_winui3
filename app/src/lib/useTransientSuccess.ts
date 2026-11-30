import { useEffect, useRef, useState } from "react";

/** How long a button shows its success check (t19-c15b). */
export const TRANSIENT_SUCCESS_MS = 1200;

/**
 * True for `durationMs` after `signal` changes to a new non-null value — not on mount, so a result that was
 * already there when the view opened does not flash. Pass something that is new per success (a completion
 * timestamp), or null while there is none. Timed the same under reduced motion: the swap itself is instant.
 */
export function useTransientSuccess(signal: unknown, durationMs = TRANSIENT_SUCCESS_MS): boolean {
  const [shown, setShown] = useState(false);
  const previous = useRef(signal);

  useEffect(() => {
    if (Object.is(previous.current, signal)) {
      return;
    }
    previous.current = signal;
    if (signal === null || signal === undefined) {
      setShown(false);
      return;
    }
    setShown(true);
    const timer = setTimeout(() => setShown(false), durationMs);
    return () => clearTimeout(timer);
  }, [signal, durationMs]);

  return shown;
}
