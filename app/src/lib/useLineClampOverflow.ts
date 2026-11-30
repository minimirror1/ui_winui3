import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * True while a `line-clamp-*` element hides text (its content is taller than its clamped box).
 * Re-measures on resize and whenever `deps` change. Its own module so tests can `vi.mock` it —
 * jsdom has no layout, so `scrollHeight`/`clientHeight` are always 0 there.
 */
export function useLineClampOverflow(ref: RefObject<HTMLElement | null>, deps: readonly unknown[]): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caller-supplied deps
  }, deps);
  return overflowing;
}
