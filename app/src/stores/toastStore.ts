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
}

export interface ToastOptions {
  /** Defaults to `"info"`, so a bare `show(message)` keeps its pre-v2 behaviour. */
  variant?: ToastVariant;
  persistent?: boolean;
  action?: ToastAction;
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
 * A persistent toast identical (message + variant) to one already on screen is not stacked again —
 * the existing id is returned — so a command that keeps failing cannot pile up sticky errors.
 */
export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  show: (message, options) => {
    const variant = options?.variant ?? "info";
    const persistent = options?.persistent ?? variant === "error";
    if (persistent) {
      const existing = get().toasts.find(
        (toast) => toast.persistent && toast.variant === variant && toast.message === message,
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
    set((state) => ({ toasts: [...state.toasts, toast] }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
