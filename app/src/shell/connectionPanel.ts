const listeners = new Set<() => void>();

/**
 * Opens `shell/ConnectionPanel.tsx` from anywhere in the shell (the nav rail's plug button, an
 * auto-connect failure, etc.) without a new zustand store — the panel itself owns `open` state
 * and just subscribes here to flip it.
 */
export function openConnectionPanel(): void {
  listeners.forEach((listener) => listener());
}

/** Returns an unsubscribe function. */
export function onOpenConnectionPanel(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
