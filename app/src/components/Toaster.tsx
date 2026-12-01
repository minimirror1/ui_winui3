import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent } from "react";
import { useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { cn } from "@/lib/cn";
import { useToastStore, type Toast, type ToastVariant } from "@/stores/toastStore";

/** How many toasts show at once from xl up; the rest wait behind a "+N" line. */
export const MAX_VISIBLE_TOASTS = 3;
/** Below xl (the 960×600 window) every docked row takes height from the page, so two at most (t19-c17b, c18b). */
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

/** Which toasts take a visible slot first: errors, then warnings, then the rest; newest first within a rank. */
const PRIORITY: Record<ToastVariant, number> = { error: 2, warning: 1, info: 0, success: 0 };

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
 * Minimal shadcn/sonner-style toast list — no new dependency, matching `components/ui/dialog.tsx`
 * and friends' no-Radix convention. Renders whatever `useToastStore` holds. Errors are `role="alert"` and stay
 * until dismissed; the other variants are `role="status"` and auto-dismiss, with the countdown paused while the
 * toast is hovered or holds focus (WCAG 2.2.1).
 *
 * Docked, not floating (t19-c18b): this is an in-flow strip that the shell (`AppShell`, under `<main>`) and the
 * detached serial-monitor window place at the bottom of their content column. It takes layout height, so the
 * page above shrinks instead of being covered — see `components/TOASTS.md` for the decision and the alternatives.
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

  // Priority then recency, at most `max` of the unfolded ones: an error keeps its slot over newer warnings and
  // info. The rest wait (their countdown starts once shown) behind a "+N" line.
  const visible = toasts
    .filter((toast) => !collapsedIds.includes(toast.id))
    .sort((a, b) => PRIORITY[b.variant] - PRIORITY[a.variant] || b.id - a.id)
    .slice(0, max);
  const hidden = toasts.length - visible.length;

  // Always mounted, 0 high when empty; the row track grows to the content (animated only without reduced motion).
  // `shrink-0`: the page's scroll area above gives up the height, so its sticky bottom bars (write bar, transport
  // bar) ride up with its bottom edge and stay visible.
  return (
    <div
      data-toaster=""
      className={cn(
        "grid shrink-0 motion-safe:transition-[grid-template-rows] motion-safe:duration-200",
        visible.length > 0 ? "grid-rows-[1fr] border-t border-border bg-canvas" : "grid-rows-[0fr]",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        {/* Capped at 96 px (t19-c19b): beyond that the strip scrolls inside itself, with edge fades, instead of
            taking more page height. Tabbing into a scrolled-off toast scrolls it into view. A large window (≥1280×760,
            where three toasts may show) gets 160 px — an error with details plus a warning whole — so the second toast is
            not cut while the page keeps ≥ 4/5 of its height (t19-c26b). */}
        {visible.length > 0 && (
          <div
            data-toast-scroll=""
            className="flex max-h-24 flex-col gap-1.5 overflow-y-auto px-4 py-2 [@media(min-width:1280px)_and_(min-height:760px)]:max-h-40"
          >
            {visible.map((toast, index) =>
              // "+N" rides on the last visible row's line (t19-c19b), outside that toast's live region so it is
              // not read out as part of the toast.
              index === visible.length - 1 && hidden > 0 ? (
                <div key={toast.id} className="flex shrink-0 items-start gap-2">
                  {/* The toast is `w-full shrink-0` (for the column); this box lets it give way so the chip stays in the
                      strip instead of past its right edge (t19-c27b). */}
                  <div className="min-w-0 flex-1">
                    <ToastItem toast={toast} onDismiss={dismiss} />
                  </div>
                  <span className="mt-2 shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {t("Toast_MoreHidden", { count: hidden })}
                  </span>
                </div>
              ) : (
                <ToastItem key={toast.id} toast={toast} onDismiss={dismiss} />
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const { t } = useTranslation();
  const { id, message, variant, persistent, action, detail, durationMs, silent } = toast;
  // Errors wrap; the rest take one line with an ellipsis, full text in `title` and behind a "Show more" toggle
  // (screen readers read the whole text either way — the truncation is visual only).
  const singleLine = variant !== "error";
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const textRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!singleLine || !element) {
      return;
    }
    const measure = () => setTruncated(element.scrollWidth > element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [singleLine, message]);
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
      // A `silent` toast was already announced by a dialog's inline alert (`captureErrorsInline`): no live role.
      role={silent ? undefined : variant === "error" ? "alert" : "status"}
      data-silent={silent ? "" : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
      className={cn(
        "flex w-full min-w-0 shrink-0 items-start gap-2 rounded-lg border border-l-4 border-border bg-card px-3 py-1 text-sm text-foreground shadow-surface",
        style.border,
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-1.5 h-4 w-4 shrink-0", style.iconColor)} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 py-1">
        {/* An error text may carry a path or URL: let it wrap inside the toast rather than widen it. */}
        <span
          ref={textRef}
          title={singleLine ? message : undefined}
          className={cn("max-w-full", singleLine && !expanded ? "truncate" : "wrap-anywhere")}
        >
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
      </div>
      {singleLine && (truncated || expanded) && (
        <Button variant="link" size="inline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-1.5 text-xs">
          {t(expanded ? "Toast_ShowLess" : "Toast_ShowMore")}
        </Button>
      )}
      {action && (
        <Button
          variant="outline"
          size="xs"
          className="mt-0.5"
          onClick={() => {
            action.onClick();
            onDismiss(id);
          }}
        >
          {action.label}
        </Button>
      )}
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
