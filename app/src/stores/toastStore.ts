import { create } from "zustand";

/**
 * `error` stays until dismissed and is announced assertively (`role="alert"`); the rest are
 * polite (`role="status"`) and auto-dismiss — see `components/Toaster.tsx` for the delays.
 */
export type ToastVariant = "info" | "success" | "warning" | "error";

/** One button next to the message; clicking it runs `onClick` and dismisses the toast. */
export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  message: string;
  variant: ToastVariant;
  /** Stays until clicked away instead of auto-dismissing. Defaults to `variant === "error"`. */
  persistent: boolean;
  action?: ToastAction;
  /** Raw text behind a friendly `message` (e.g. the backend error), shown folded under "자세히". */
  detail?: string;
  /** Auto-dismiss delay overriding the per-variant default (ignored when `persistent`). */
  durationMs?: number;
}

export interface ToastOptions {
  /** Defaults to `"info"`, so a bare `show(message)` keeps its pre-v2 behaviour. */
  variant?: ToastVariant;
  persistent?: boolean;
  action?: ToastAction;
  /** Dropped when it is empty or equal to `message`. */
  detail?: string;
  /** E.g. a longer window for an Undo action; defaults to the per-variant delay in `Toaster.tsx`. */
  durationMs?: number;
}

interface ToastState {
  toasts: Toast[];
  show: (message: string, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
}

let nextId = 0;

/**
 * Central toast queue `ipc/invoke.ts` pushes a failure onto instead of letting it disappear into
 * a silent `catch {}` the way the legacy WinUI code did (`docs/migration-status.md` §5 "에러 처리
 * 중앙화" — an intentional behavior change). Rendered by `components/Toaster.tsx`.
 *
 * A persistent toast identical (message + variant + detail) to one already on screen is not stacked
 * again — the existing id is returned — so a command that keeps failing cannot pile up sticky errors,
 * while two different raw failures that share a generic friendly message both stay visible.
 */
export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  show: (message, options) => {
    const variant = options?.variant ?? "info";
    const persistent = options?.persistent ?? variant === "error";
    const detail = options?.detail && options.detail !== message ? options.detail : undefined;
    if (persistent) {
      const existing = get().toasts.find(
        (toast) =>
          toast.persistent &&
          toast.variant === variant &&
          toast.message === message &&
          toast.detail === detail,
      );
      if (existing) {
        return existing.id;
      }
    }
    const id = nextId++;
    const toast: Toast = { id, message, variant, persistent };
    if (options?.action) {
      toast.action = options.action;
    }
    if (detail) {
      toast.detail = detail;
    }
    if (options?.durationMs !== undefined) {
      toast.durationMs = options.durationMs;
    }
    set((state) => ({ toasts: [...state.toasts, toast] }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
