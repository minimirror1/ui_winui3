import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface DialogProps {
  open: boolean;
  /** Called when the user asks to dismiss the dialog (overlay click or the explicit close button). */
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}

/**
 * Port of WinUI `ContentDialog` — a minimal shadcn-style modal, no Radix dep (matches
 * `components/ui/switch.tsx` / `select.tsx`). Controlled: the caller owns `open`.
 */
export function Dialog({ open, onOpenChange, children }: DialogProps) {
  if (!open) {
    return null;
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/50"
        onClick={() => onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 min-w-[320px] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 shadow-lg"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function DialogHeader({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mb-3 space-y-1", className)}>{children}</div>;
}

export function DialogTitle({ className, children }: { className?: string; children: ReactNode }) {
  return <h2 className={cn("text-sm font-semibold", className)}>{children}</h2>;
}

export function DialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-4 flex justify-end gap-2", className)}>{children}</div>;
}
