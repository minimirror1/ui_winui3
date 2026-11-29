import { create } from "zustand";

export interface Toast {
  id: number;
  message: string;
  /** Stays until clicked away instead of auto-dismissing — for a warning the user must read. */
  persistent?: boolean;
}

interface ToastState {
  toasts: Toast[];
  show: (message: string, options?: { persistent?: boolean }) => number;
  dismiss: (id: number) => void;
}

let nextId = 0;

/**
 * Central toast queue `ipc/invoke.ts` pushes a failure onto instead of letting it disappear into
 * a silent `catch {}` the way the legacy WinUI code did (`docs/migration-status.md` §5 "에러 처리
 * 중앙화" — an intentional behavior change). Rendered by `components/Toaster.tsx`.
 */
export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  show: (message, options) => {
    const id = nextId++;
    const toast: Toast = options?.persistent ? { id, message, persistent: true } : { id, message };
    set((state) => ({ toasts: [...state.toasts, toast] }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
