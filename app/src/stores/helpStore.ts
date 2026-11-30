import { create } from "zustand";
import i18n from "@/i18n";
import { getTopicForScreen, type ScreenKey } from "@/manual";

/** `anchor` is a heading id inside the topic; the sheet scrolls to and flashes it on open. */
export type HelpTarget = { topicId: string; anchor?: string } | { screenKey: ScreenKey; anchor?: string };

interface HelpState {
  topicId: string | null;
  anchor: string | null;
  /** Bumped by every `open()`, so opening the same topic + anchor again scrolls and flashes again. */
  requestId: number;
  open: (target: HelpTarget) => void;
  close: () => void;
}

/**
 * Central "what help topic is open" state for F1 (`useHelpHotkey`) and every page's `?`
 * (`HelpButton`) — both resolve to a topic id here so `HelpSheet` (mounted once in `AppShell`)
 * only ever has one thing to render. A `screenKey` resolves via `getTopicForScreen` using the
 * current UI language read directly off the `i18next` singleton, since a zustand store has no
 * React context to pull it from.
 */
export const useHelpStore = create<HelpState>((set) => ({
  topicId: null,
  anchor: null,
  requestId: 0,
  open: (target) => {
    const anchor = target.anchor ?? null;
    if ("topicId" in target) {
      set((state) => ({ topicId: target.topicId, anchor, requestId: state.requestId + 1 }));
      return;
    }
    const lang = i18n.language === "en" ? "en" : "ko";
    const topic = getTopicForScreen(lang, target.screenKey);
    if (topic) {
      set((state) => ({ topicId: topic.id, anchor, requestId: state.requestId + 1 }));
    }
  },
  close: () => set({ topicId: null, anchor: null }),
}));
