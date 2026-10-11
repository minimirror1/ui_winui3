import { create } from "zustand";
import i18n from "@/i18n";
import { getTopicForScreen, type ScreenKey } from "@/manual";

export type HelpTarget = { topicId: string } | { screenKey: ScreenKey };

interface HelpState {
  topicId: string | null;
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
  open: (target) => {
    if ("topicId" in target) {
      set({ topicId: target.topicId });
      return;
    }
    const lang = i18n.language === "en" ? "en" : "ko";
    const topic = getTopicForScreen(lang, target.screenKey);
    if (topic) {
      set({ topicId: topic.id });
    }
  },
  close: () => set({ topicId: null }),
}));
