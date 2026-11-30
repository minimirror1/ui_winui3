import { useEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { cn } from "@/lib/cn";
import { useToastStore, type Toast, type ToastVariant } from "@/stores/toastStore";

/** How many toasts show at once from xl up; the rest wait behind a "+N" line. */
export const MAX_VISIBLE_TOASTS = 3;
/** Below xl (the 960-wide window) the stack would cover the page's middle-right column: two at most (t19-c17b). */
export const MAX_VISIBLE_TOASTS_NARROW = 2;
/**
 * A plain info/success toast (no action, not persistent) that a newer toast has arrived behind is folded into
 * the "+N" line instead of keeping a slot, and is dropped this long after folding — a quick confirmation should
 * not hold up an error or a warning. Errors, warnings, persistent and action toasts never fold.
 */
export const COLLAPSED_DISMISS_MS = 2000;

const XL_QUERY = "(min-width: 1280px)";
function subscribeXl(onChange: () => void) {
  const list = window.matchMedia(XL_QUERY);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}
const isXl = () => window.matchMedia(XL_QUERY).matches;

/** Folds into "+N" once a newer toast exists (see COLLAPSED_DISMISS_MS). */
function isCollapsible(toast: Toast): boolean {
  return (toast.variant === "info" || toast.variant === "success") && !toast.persistent && !toast.action;
}

/**
 * Auto-dismiss delay per variant. Warning gets longer than info/success because it usually asks
 * the operator to check something; error has none (persistent by default).
 */
const AUTO_DISMISS_MS: Record<ToastVariant, number> = {
  info: 5000,
  success: 5000,
  warning: 8000,
  error: 5000, // only used if a caller opts an error out of `persistent`
};

/** Left accent + icon tint per variant, from existing theme tokens; the icon and the screen-reader
 *  severity label keep it from being colour-only. Text stays --foreground. */
const VARIANT_STYLE: Record<ToastVariant, { icon: LucideIcon; border: string; iconColor: string; label: string }> = {
  info: {
    icon: Info,
    border: "border-l-[color:var(--accent)]",
    iconColor: "text-[color:var(--accent)]",
    label: "Toast_Severity_Info",
  },
  success: {
    icon: CircleCheck,
    border: "border-l-[color:var(--conn-success-fg)]",
    iconColor: "text-[color:var(--conn-success-fg)]",
    label: "Toast_Severity_Success",
  },
  warning: {
    icon: TriangleAlert,
    border: "border-l-[color:var(--status-pending)]",
    iconColor: "text-[color:var(--status-pending)]",
    label: "Toast_Severity_Warning",
  },
  error: {
    icon: CircleX,
    border: "border-l-[color:var(--danger)]",
    iconColor: "text-[color:var(--danger)]",
    label: "Toast_Severity_Error",
  },
};

/**
 * Minimal shadcn/sonner-style toast stack — no new dependency, matching `components/ui/dialog.tsx`
 * and friends' no-Radix convention. Mounted once in `App.tsx`; renders whatever `useToastStore`
 * holds. Errors are `role="alert"` and stay until dismissed; the other variants are
 * `role="status"` and auto-dismiss, with the countdown paused while the toast is hovered or holds
 * focus (WCAG 2.2.1).
 */
export function Toaster() {
  const { t } = useTranslation();
  const toasts = useToastStore((state) => state.toasts);
  const dismiss = useToastStore((state) => state.dismiss);
  const max = useSyncExternalStore(subscribeXl, isXl) ? MAX_VISIBLE_TOASTS : MAX_VISIBLE_TOASTS_NARROW;

  // Plain info/success toasts with a newer toast behind them: counted in "+N", dropped shortly after.
  const newestId = toasts.length > 0 ? toasts[toasts.length - 1].id : -1;
  const collapsedIds = toasts.filter((toast) => toast.id !== newestId && isCollapsible(toast)).map((toast) => toast.id);
  const collapsedKey = collapsedIds.join(",");
  useEffect(() => {
    if (!collapsedKey) {
      return;
    }
    const ids = collapsedKey.split(",").map(Number);
    const timer = setTimeout(() => ids.forEach(dismiss), COLLAPSED_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [collapsedKey, dismiss]);

  if (toasts.length === 0) {
    return null;
  }

  // Newest first, at most `max` of the unfolded ones; the older ones wait (their countdown starts once shown)
  // behind a "+N" line, so a burst cannot grow the stack over the page.
  const visible = toasts
    .filter((toast) => !collapsedIds.includes(toast.id))
    .slice(-max)
    .reverse();
  const hidden = toasts.length - visible.length;

  // Bottom right, lifted clear of the pages' pinned write/transport bars (t19-c16b): the top-right stack of
  // t19-c15b sat on the pane headers and their actions at 960×600, and a stack on the bottom edge covered the bars.
  // The band in between is scrollable page body. Newest sits nearest the corner (column-reverse), the "+N" line on
  // top; narrower below xl. The stack itself lets clicks through (only the toasts take them).
  // t19-c17b: bottom-34 + w-72 below xl came out of a per-page box-intersection sweep at 960×600 (audit
  // ux-audit-2026-12-01-c17b/overlap.md): no lift is overlap-free there, but this one leaves the card Stop, power
  // Apply ON, the scan-range inputs and the file-info change-file button uncovered.
  return createPortal(
    <div
      data-toaster=""
      className="pointer-events-none fixed bottom-34 right-4 z-[100] flex w-72 max-w-[calc(100vw-2rem)] flex-col-reverse items-end gap-2 xl:w-sm"
    >
      {visible.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
      ))}
      {hidden > 0 && (
        <p className="rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground shadow-surface">
          {t("Toast_MoreHidden", { count: hidden })}
        </p>
      )}
    </div>,
    document.body,
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const { t } = useTranslation();
  const { id, message, variant, persistent, action, detail, durationMs } = toast;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const remainingMs = useRef(durationMs ?? AUTO_DISMISS_MS[variant]);
  const paused = hovered || focused;

  useEffect(() => {
    if (persistent || paused) {
      return;
    }
    const startedAt = Date.now();
    const timer = setTimeout(() => onDismiss(id), remainingMs.current);
    return () => {
      clearTimeout(timer);
      remainingMs.current -= Date.now() - startedAt;
    };
  }, [id, persistent, paused, onDismiss]);

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFocused(false);
    }
  };

  const style = VARIANT_STYLE[variant];
  const Icon = style.icon;

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
      className={cn(
        "pointer-events-auto flex w-full items-start gap-2 rounded-lg border border-l-4 border-border bg-background p-3 text-sm text-foreground shadow-lg",
        style.border,
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 h-4 w-4 shrink-0", style.iconColor)} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        {/* An error text may carry a path or URL: let it wrap inside the toast rather than widen it. */}
        <span className="wrap-anywhere">
          <span className="sr-only">{t(style.label)}: </span>
          {message}
        </span>
        {detail && (
          <Disclosure summary={t("Toast_Details")} className="w-full text-xs [&>button]:text-xs [&>button]:font-normal">
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere font-mono text-muted-foreground">
              {detail}
            </p>
          </Disclosure>
        )}
        {action && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              action.onClick();
              onDismiss(id);
            }}
          >
            {action.label}
          </Button>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => onDismiss(id)}
        aria-label={t("Toast_Dismiss")}
        className="text-muted-foreground hover:text-foreground"
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </Button>
    </div>
  );
}
