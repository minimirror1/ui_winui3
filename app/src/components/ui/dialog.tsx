import { createPortal } from "react-dom";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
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
  /**
   * Panel width cap: `sm` confirms/prompts (default), `md` small forms/logs, `lg` reports/the help sheet,
   * `xl` side-by-side comparisons (the file save compare).
   */
  size?: DialogSize;
}

export type DialogSize = "sm" | "md" | "lg" | "xl";

/**
 * Every size is also capped at the viewport minus 1rem a side, so no dialog is wider than the window
 * (the app's minimum is 960×600, `tauri.conf.json`).
 */
const SIZE_CLASS: Record<DialogSize, string> = {
  sm: "max-w-[min(calc(100vw-2rem),28rem)]",
  md: "max-w-[min(calc(100vw-2rem),36rem)]",
  lg: "max-w-[min(calc(100vw-2rem),48rem)]",
  xl: "max-w-[min(calc(100vw-2rem),64rem)]",
};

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
export function Dialog({ open, onOpenChange, children, initialFocusRef, size = "sm" }: DialogProps) {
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
        {/* Never taller than the window: a `DialogBody` takes the overflow so the header and footer
            stay put; without one, the panel itself scrolls as the fallback. */}
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={cn(
            "relative z-10 flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-y-auto rounded-lg border border-border bg-background p-4 text-foreground shadow-lg",
            SIZE_CLASS[size],
          )}
        >
          {children}
        </div>
      </div>
    </DialogTitleIdContext.Provider>,
    document.body,
  );
}

/** Title (+ optional `DialogDescription`, extra header content) above the body: one rhythm in every dialog. */
export function DialogHeader({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mb-4 shrink-0 space-y-1.5", className)}>{children}</div>;
}

/** The one-line summary under a `DialogTitle`. */
export function DialogDescription({ className, ...props }: ComponentPropsWithoutRef<"p">) {
  return <p className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

/**
 * The part of a dialog that scrolls when the content is taller than the window, between a fixed
 * `DialogHeader` and an always-visible `DialogFooter`. `-m-1 p-1` keeps the focus ring (2px outline
 * + 2px offset) of a control at the edge from being clipped by the scroll box. When it overflows and
 * holds nothing focusable (a long message), it becomes a tab stop itself so the keyboard can scroll it.
 */
export const DialogBody = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div">>(function DialogBody(
  { className, ...props },
  forwardedRef,
) {
  const titleId = useContext(DialogTitleIdContext);
  const ownRef = useRef<HTMLDivElement | null>(null);

  // Written to the node, not state: content can change on any render (hence no deps) and the box
  // resizes with the window. The attributes are never passed as props, so React leaves them alone.
  useLayoutEffect(() => {
    const body = ownRef.current;
    if (!body) {
      return;
    }
    const update = () => {
      if (body.scrollHeight > body.clientHeight && body.querySelector(FOCUSABLE_SELECTOR) === null) {
        body.tabIndex = 0;
        body.setAttribute("role", "region");
        if (titleId) {
          body.setAttribute("aria-labelledby", titleId);
        }
      } else {
        body.removeAttribute("tabindex");
        body.removeAttribute("role");
        body.removeAttribute("aria-labelledby");
      }
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(body);
    return () => observer?.disconnect();
  });

  const setRef = (node: HTMLDivElement | null) => {
    ownRef.current = node;
    if (typeof forwardedRef === "function") {
      forwardedRef(node);
    } else if (forwardedRef) {
      forwardedRef.current = node;
    }
  };

  return (
    <div
      ref={setRef}
      data-dialog-body=""
      className={cn("-m-1 min-h-0 overflow-y-auto p-1", className)}
      {...props}
    />
  );
});

/**
 * A dialog that wants its subject announced focuses this title (`tabIndex={-1}` + `initialFocusRef`);
 * `app.css` keeps a ring off that programmatic focus (see the dialog rule next to the focus ring).
 */
export const DialogTitle = forwardRef<HTMLHeadingElement, ComponentPropsWithoutRef<"h2">>(
  function DialogTitle({ className, ...props }, ref) {
    const titleId = useContext(DialogTitleIdContext);
    return (
      <h2
        ref={ref}
        id={titleId}
        className={cn("text-base font-semibold leading-snug", className)}
        {...props}
      />
    );
  },
);

/**
 * The action row: its own band (top border, `--canvas` fill) bleeding to the panel edges, buttons
 * right-aligned in reading order — secondary first, the primary last (rightmost); a destructive
 * action uses `variant="danger"`, and anything that belongs on the far left takes `mr-auto`.
 */
export function DialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "-mx-4 -mb-4 mt-4 flex shrink-0 flex-wrap items-center justify-end gap-2 rounded-b-lg border-t border-border bg-canvas px-4 py-3",
        className,
      )}
    >
      {children}
    </div>
  );
}
