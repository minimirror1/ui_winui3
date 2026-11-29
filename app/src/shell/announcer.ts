import { create } from "zustand";

/** Long enough for a screen reader to notice the region went empty before the new text lands. */
export const ANNOUNCE_CLEAR_MS = 100;

/** Marks the shell's one live region so the "already said elsewhere" check can skip it. */
export const ANNOUNCER_ATTR = "data-status-announcer";

interface AnnouncerState {
  message: string;
}

/** What `StatusAnnouncer` renders. Written only through `announce()`. */
export const useAnnouncerStore = create<AnnouncerState>(() => ({ message: "" }));

let pending: ReturnType<typeof setTimeout> | undefined;

const squash = (text: string) => text.replace(/\s+/g, "");

/**
 * True when another live region (a toast — `Toaster` is `role="status"`/`"alert"` — or an inline
 * `role="alert"` such as `ConnectErrorBlock`) already holds this sentence, so it has been read out.
 * Whitespace is ignored because those regions split one sentence over several elements.
 */
function shownElsewhere(message: string): boolean {
  const wanted = squash(message);
  return Array.from(document.querySelectorAll('[role="status"], [role="alert"]')).some(
    (region) => !region.hasAttribute(ANNOUNCER_ATTR) && squash(region.textContent ?? "").includes(wanted),
  );
}

/**
 * Says `message` once through the shell's polite live region. Every call is treated as a new
 * event: the region is emptied first and refilled after `ANNOUNCE_CLEAR_MS`, so the same sentence
 * twice in a row is read twice. Callers that derive messages from state must therefore call this
 * only on a transition (`useStatusAnnouncements` does).
 *
 * Toast dedupe: when the event also raised a toast (or an inline alert) with the same text, that
 * region has already read it, so this call is dropped. Event sources that toast use the same
 * i18n key here as in their toast (e.g. `Connection_Connected_Toast`, `Connection_Lost_Toast`).
 */
export function announce(message: string): void {
  if (!message || shownElsewhere(message)) {
    return;
  }
  clearTimeout(pending);
  useAnnouncerStore.setState({ message: "" });
  pending = setTimeout(() => useAnnouncerStore.setState({ message }), ANNOUNCE_CLEAR_MS);
}

/** For components: `const announce = useAnnounce();`. */
export function useAnnounce(): (message: string) => void {
  return announce;
}

/** For tests. */
export function resetAnnouncer(): void {
  clearTimeout(pending);
  useAnnouncerStore.setState({ message: "" });
}
