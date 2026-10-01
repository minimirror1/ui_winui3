import { create } from "zustand";

export interface Toast {
  id: number;
  message: string;
}

interface ToastState {
  toasts: Toast[];
  show: (message: string) => number;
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
  show: (message) => {
    const id = nextId++;
    set((state) => ({ toasts: [...state.toasts, { id, message }] }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
