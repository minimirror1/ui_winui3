const listeners = new Set<(initialPort?: string) => void>();

/**
 * Opens `shell/ConnectionPanel.tsx` from anywhere in the shell (진단 › 연결 상태's 연결 패널 열기
 * button, 설정 › 연결's port selector, an auto-connect failure, etc.) without a new zustand
 * store — the panel itself owns `open` state and just subscribes here to flip it. `initialPort`,
 * when given, seeds the panel's port selection so a port picked on another screen carries over.
 */
export function openConnectionPanel(initialPort?: string): void {
  listeners.forEach((listener) => listener(initialPort));
}

/** Returns an unsubscribe function. */
export function onOpenConnectionPanel(listener: (initialPort?: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
