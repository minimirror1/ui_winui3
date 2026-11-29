import { createPortal } from "react-dom";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useRef,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/cn";

export interface DialogProps {
  open: boolean;
  /** Called when the user asks to dismiss the dialog (overlay click or the explicit close button). */
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  /**
   * Focus this element on open instead of the first focusable element in the panel — e.g. a
   * heading, so a screen reader announces the dialog's subject before any content inside it.
   */
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/** Threads the `DialogTitle` id to `Dialog` so the panel can set `aria-labelledby`. */
const DialogTitleIdContext = createContext<string | undefined>(undefined);

/** Elements the focus trap/initial-focus logic treats as reachable by Tab. */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keystrokes a dialog has already answered — see `answersKey`. */
const answeredKeys = new WeakSet<Event>();

/**
 * Whether this dialog answers the keystroke: it must be the topmost, the last modal panel in the
 * body, since a dialog opened over another (the unsaved-edits confirm over the help sheet) mounts
 * after it. Every open dialog has its own `document` listener, so without this the sheet would
 * close on the very Escape that dismisses the confirm, and the two focus traps would pull Tab back
 * and forth. A keystroke is answered once: a browser can commit React between two listeners of one
 * event, and then the dialog that answered is already gone and the one underneath looks topmost.
 */
function answersKey(panel: HTMLElement | null, event: KeyboardEvent): boolean {
  const panels = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  if (answeredKeys.has(event) || panels[panels.length - 1] !== panel) {
    return false;
  }
  answeredKeys.add(event);
  return true;
}

/**
 * Port of WinUI `ContentDialog` — a minimal shadcn-style modal, no Radix dep (matches
 * `components/ui/switch.tsx` / `select.tsx`). Controlled: the caller owns `open`.
 */
export function Dialog({ open, onOpenChange, children, initialFocusRef }: DialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  // Hooks run unconditionally (no early return above them) — they just no-op while closed.
  useEffect(() => {
    if (!open) {
      return;
    }
    // Put focus back on whatever opened the dialog once it closes, unless that element went away
    // with it. A caller that restores focus itself (`useLeaveGuard`) aims at the same element.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const restoreFocus = () => {
      if (opener?.isConnected) {
        opener.focus();
      }
    };
    if (initialFocusRef?.current) {
      initialFocusRef.current.focus();
      return restoreFocus;
    }
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    focusable?.[0]?.focus();
    return restoreFocus;
  }, [open, initialFocusRef]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (!answersKey(panelRef.current, event)) {
        return;
      }

      if (event.key === "Escape") {
        onOpenChange(false);
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const panel = panelRef.current;
      if (!panel) {
        return;
      }
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!panel.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  if (!open) {
    return null;
  }

  return createPortal(
    <DialogTitleIdContext.Provider value={titleId}>
      <div className="fixed inset-0 z-50 flex items-center justify-center">
        <div
          className="absolute inset-0 bg-black/50"
          onClick={() => onOpenChange(false)}
          aria-hidden="true"
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="relative z-10 min-w-[320px] rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-4 text-[hsl(var(--foreground))] shadow-lg"
        >
          {children}
        </div>
      </div>
    </DialogTitleIdContext.Provider>,
    document.body,
  );
}

export function DialogHeader({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mb-3 space-y-1", className)}>{children}</div>;
}

export const DialogTitle = forwardRef<HTMLHeadingElement, ComponentPropsWithoutRef<"h2">>(
  function DialogTitle({ className, ...props }, ref) {
    const titleId = useContext(DialogTitleIdContext);
    return <h2 ref={ref} id={titleId} className={cn("text-sm font-semibold", className)} {...props} />;
  },
);

export function DialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-4 flex justify-end gap-2", className)}>{children}</div>;
}
