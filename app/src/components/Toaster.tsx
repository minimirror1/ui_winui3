import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useToastStore } from "@/stores/toastStore";

const AUTO_DISMISS_MS = 5000;

/**
 * Minimal shadcn/sonner-style toast stack — no new dependency, matching `components/ui/dialog.tsx`
 * and friends' no-Radix convention. Mounted once in `App.tsx`; renders whatever
 * `useToastStore` holds, each toast auto-dismissing after 5s (unless `persistent`) or on click.
 */
export function Toaster() {
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);

  if (toasts.length === 0) {
    return null;
  }

  return createPortal(
    <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2">
      {toasts.map((toast) => (
        <ToastItem
          key={toast.id}
          id={toast.id}
          message={toast.message}
          persistent={toast.persistent ?? false}
          onDismiss={dismiss}
        />
      ))}
    </div>,
    document.body,
  );
}

function ToastItem({
  id,
  message,
  persistent,
  onDismiss,
}: {
  id: number;
  message: string;
  persistent: boolean;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    if (persistent) {
      return;
    }
    const timer = setTimeout(() => onDismiss(id), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [id, persistent, onDismiss]);

  return (
    <div
      role="alert"
      className="flex min-w-[240px] max-w-sm items-start justify-between gap-2 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3 text-sm text-[hsl(var(--foreground))] shadow-lg"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label="Dismiss"
        className="text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
      >
        ×
      </button>
    </div>
  );
}
