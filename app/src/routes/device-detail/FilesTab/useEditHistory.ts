import { useReducer, useRef } from "react";

/** Edits of the same kind closer together than this merge into one undo step. */
export const COALESCE_MS = 1000;
const MAX_STEPS = 200;

interface History {
  resetKey: string;
  past: string[];
  present: string;
  future: string[];
  /** The kind of the last commit, `null` once undo/redo broke the group. */
  lastKind: string | null;
  lastAt: number;
}

/**
 * One undo history for a text whose current value lives elsewhere (`content`, applied through
 * `apply`). A native `<textarea>` undo would miss every programmatic change, so typing, value-field
 * edits and loads all go through `commit`.
 *
 * `kind` groups steps: consecutive commits of the same kind less than `COALESCE_MS` apart are one
 * step (a burst of typing, a number typed into one field); `"load"` is always its own step. The
 * history starts over whenever `resetKey` changes or `content` changes from outside — a different
 * file, or the same file read again.
 */
export function useEditHistory(content: string, resetKey: string, apply: (next: string) => void) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const ref = useRef<History | null>(null);
  if (!ref.current || ref.current.resetKey !== resetKey || ref.current.present !== content) {
    ref.current = { resetKey, past: [], present: content, future: [], lastKind: null, lastAt: 0 };
  }
  const history = ref.current;

  const move = (from: "past" | "future") => {
    const h = ref.current;
    if (!h) return null;
    const source = h[from];
    const next = source[source.length - 1];
    if (next === undefined) return null;
    const to = from === "past" ? "future" : "past";
    ref.current = {
      ...h,
      [from]: source.slice(0, -1),
      [to]: [...h[to], h.present],
      present: next,
      lastKind: null,
    };
    apply(next);
    rerender();
    return next;
  };

  return {
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    commit(next: string, kind: string) {
      const h = ref.current;
      if (!h || next === h.present) return;
      const now = Date.now();
      const merge = kind !== "load" && kind === h.lastKind && now - h.lastAt < COALESCE_MS;
      ref.current = {
        ...h,
        past: merge ? h.past : [...h.past, h.present].slice(-MAX_STEPS),
        present: next,
        future: [],
        lastKind: kind,
        lastAt: now,
      };
      apply(next);
      rerender();
    },
    /** Returns the restored text, or `null` when there was nothing to undo. */
    undo: () => move("past"),
    redo: () => move("future"),
  };
}
