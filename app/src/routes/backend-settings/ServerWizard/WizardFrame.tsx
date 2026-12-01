import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Check as CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import { WIZARD_COLUMN } from "./format";
import { NUMBERED_STEPS, stepNumber, type Mode, type StepId } from "./machine";

export interface PrimaryAction {
  label: string;
  onClick: () => void;
  /** While an async check runs: the button reads `확인 중…` and is disabled (§B.0). */
  busy?: boolean;
  disabled?: boolean;
}

/**
 * Title + one-sentence description + progress + footer around a step's body (§B.0). One primary
 * button per screen, on the right; `이전` on the left; `나중에 하기` top right. Focus moves to the
 * `<h2>` on every screen change (§E.6), and the frame owns the keyboard rules of §B.9.
 */
export function WizardFrame({
  mode,
  step,
  title,
  description,
  children,
  primary,
  secondary,
  onBack,
  onLater,
}: {
  mode: Mode;
  step: StepId;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  primary?: PrimaryAction;
  /** An outline button left of the primary one (e.g. `처음부터 다시`). */
  secondary?: { label: string; onClick: () => void };
  onBack?: () => void;
  /** `나중에 하기` / back-to-settings; absent while the commit runner is running. */
  onLater?: () => void;
}) {
  const { t } = useTranslation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLOListElement>(null);
  const descriptionId = useId();
  const single = mode === "keyOnly" || mode === "devicesOnly";
  const number = single ? null : stepNumber(step);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  // A rail too wide for the row scrolls sideways; keep the current step in it (the counter names it anyway).
  useLayoutEffect(() => {
    const rail = railRef.current;
    const current = rail?.querySelector<HTMLElement>('[aria-current="step"]');
    if (rail && current && current.offsetLeft + current.offsetWidth > rail.scrollLeft + rail.clientWidth) {
      rail.scrollLeft = current.offsetLeft + current.offsetWidth - rail.clientWidth;
    }
  }, [number]);

  useRevealErrors(bodyRef, Boolean(children));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (event.key === "Escape" && onLater) {
      if (event.defaultPrevented) {
        return; // A combobox list consumed it.
      }
      event.preventDefault();
      onLater();
      return;
    }
    if (event.key === "ArrowLeft" && event.altKey && onBack) {
      event.preventDefault();
      onBack();
      return;
    }
    if (event.key === "Enter" && primary && !primary.busy && !primary.disabled) {
      // Only from text inputs: buttons/links/selects already act on Enter, and an open combobox
      // list (`aria-expanded`) uses Enter to pick a suggestion.
      if (event.defaultPrevented || target.tagName !== "INPUT" || target.getAttribute("aria-expanded") === "true") {
        return;
      }
      const type = (target as HTMLInputElement).type;
      if (type === "checkbox" || type === "button") {
        return;
      }
      event.preventDefault();
      primary.onClick();
    }
  };

  const laterButton = onLater && (
    <Button variant="ghost" size="sm" className="shrink-0" onClick={onLater}>
      {single ? t("RegWizard_BackToSettings") : t("RegWizard_Later")}
    </Button>
  );

  return (
    // Centered card. A short step hugs its content; a tall one shrinks to the free height of its flex parent (설정 page →
    // `<main>`, which already gives way to the docked toast strip), so the progress row, title and footer stay on screen
    // and only the step body scrolls — `<main>` itself never scrolls here. The 16rem floor keeps a usable body in a tiny
    // window; below it `<main>` scrolls instead.
    <div className={cn(WIZARD_COLUMN, "flex min-h-64 flex-1 flex-col")} onKeyDown={onKeyDown}>
      <div data-wizard-card="" className="flex min-h-0 flex-col rounded-xl border border-border bg-card shadow-sm">
        {number !== null && (
          // One row: counter (always names the current step) · rail (scrolls sideways if it must) · 나중에 하기; the thin
          // progress bar is the row's bottom edge (in place of a border), so it costs no height of its own (t19-c26b).
          <div className="relative shrink-0 rounded-t-xl bg-[hsl(var(--muted)/0.4)] px-6 py-1">
            <div className="flex items-center gap-4">
              <p className="shrink-0 text-xs font-medium text-muted-foreground">
                {t("RegWizard_ProgressText", {
                  n: number,
                  total: NUMBERED_STEPS.length,
                  name: t(`RegWizard_StepName_${step}`),
                })}
              </p>
              <ol
                ref={railRef}
                aria-label={t("RegWizard_ProgressLabel")}
                className="relative flex min-w-0 flex-1 gap-x-3 overflow-x-auto whitespace-nowrap text-xs [scrollbar-width:none]"
              >
                {NUMBERED_STEPS.map((id, index) => {
                  const current = index + 1 === number;
                  const done = index + 1 < number;
                  return (
                    <li
                      key={id}
                      aria-current={current ? "step" : undefined}
                      className={cn(
                        "flex shrink-0 items-center gap-1",
                        current ? "font-semibold text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {done && <CheckIcon size={12} aria-hidden="true" />}
                      {t(`RegWizard_StepName_${id}`)}
                    </li>
                  );
                })}
              </ol>
              {laterButton || (
                // Keeps the rail the same width when `나중에 하기` is absent (commit runner).
                <Button variant="ghost" size="sm" className="invisible shrink-0" aria-hidden="true" tabIndex={-1} disabled>
                  {t("RegWizard_Later")}
                </Button>
              )}
            </div>
            <div className="absolute inset-x-0 bottom-0">
              <Progress size="xs" value={(number / NUMBERED_STEPS.length) * 100} />
            </div>
          </div>
        )}

        <div className="flex min-h-0 flex-col gap-3 px-6 pt-3 pb-3">
          <div className="flex shrink-0 items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-0.5">
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold" aria-describedby={description ? descriptionId : undefined}>
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="text-sm text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
            {/* Without a progress header (intro, single-screen modes) the button sits beside the title. */}
            {number === null && laterButton}
          </div>

          {/* The negative margins + padding keep focus rings and the scrollbar off the clipping edge; the CSS scroll
              shadows (no overlay, so nothing is covered) show only on a side with more content past it. */}
          {children && (
            <div
              ref={bodyRef}
              data-wizard-body=""
              className="-mx-6 -my-1 min-h-0 space-y-4 overflow-y-auto px-6 py-1"
            >
              {children}
            </div>
          )}

          {(primary || onBack || secondary) && (
            <div className="flex shrink-0 items-center gap-2 border-t border-border pt-2.5">
              {onBack && (
                <Button variant="outline" onClick={onBack}>
                  {t("RegWizard_Back")}
                </Button>
              )}
              <div className="flex-1" />
              {secondary && (
                <Button variant="outline" onClick={secondary.onClick}>
                  {secondary.label}
                </Button>
              )}
              {primary && (
                <Button data-wizard-primary="" onClick={primary.onClick} disabled={primary.busy || primary.disabled}>
                  {primary.busy ? t("RegWizard_Checking") : primary.label}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps a newly shown error in sight inside the scrolling step body: a `role="alert"` block that
 * appears, or the focused field turning `aria-invalid` (or focus landing on an invalid field) —
 * then its whole `WizardField`, so the error line under the control shows too. `block: "nearest"`
 * scrolls only as far as needed (instantly under `prefers-reduced-motion`); the card fits the
 * window, so the page itself does not move.
 *
 * A new alert block also takes focus when focus was lost — on `<body>` or still on the footer's
 * primary button (disabled while it checked): its first action button (`키 다시 입력`, `다시 시도`…)
 * gets it. Not the block itself: `role="alert"` already announces the whole text, and focusing the
 * region would read it a second time; a button reads only its label. Focus in a field or elsewhere
 * stays put, and nothing moves on first render (the observer only sees later changes).
 */
/** An alert's first action: not a `자세히 보기` toggle (`aria-expanded`), not the troubleshooting link (leaves the wizard). */
const ACTION = "button:not([aria-expanded]):not([disabled])";

function useRevealErrors(bodyRef: RefObject<HTMLDivElement | null>, hasBody: boolean) {
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    const behavior: ScrollBehavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    // jsdom has no `scrollIntoView`.
    const reveal = (el: Element) => (el.closest("[data-wizard-field]") ?? el).scrollIntoView?.({ block: "nearest", behavior });
    // An alert about a field (API key, server address, store list, new store name) also keeps that field in sight: the
    // step marks it with `data-wizard-error-anchor`. When field + alert (or at least field + the alert's first action) fit, scroll the body so
    // the field's top sits at the body's top (only if either is cut off); otherwise the action wins — the user's next step.
    const revealAlert = (alert: Element) => {
      // The nearest marked field above the alert (a step may mark more than one, e.g. the store list and the new-store name).
      const anchor = [...body.querySelectorAll("[data-wizard-error-anchor]")]
        .filter((el) => el.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING)
        .at(-1);
      if (!anchor) {
        reveal(alert);
        return;
      }
      const action = alert.querySelector(ACTION);
      const frame = body.getBoundingClientRect();
      const top = anchor.getBoundingClientRect().top;
      const bottom = alert.getBoundingClientRect().bottom;
      if (top >= frame.top && bottom <= frame.bottom) {
        return;
      }
      // 4 px = the body's `py-1`, so the field's focus ring is not clipped. A tall alert (long text, details) may not fit
      // with the field; field down to the action button (title, text, button) is the next best.
      const inset = 4;
      const fits = (end: number) => end - top + 2 * inset <= body.clientHeight;
      if (fits(bottom) || (action && fits(action.getBoundingClientRect().bottom))) {
        body.scrollTo?.({ top: body.scrollTop + top - frame.top - inset, behavior });
      } else {
        (action ?? alert).scrollIntoView?.({ block: "nearest", behavior });
      }
    };
    const focusFirstAction = (alert: Element) => {
      const active = document.activeElement;
      if (active && active !== document.body && !active.matches("[data-wizard-primary]")) {
        return;
      }
      alert.querySelector<HTMLElement>(ACTION)?.focus({ preventScroll: true });
    };
    // An inline confirmation (`role="alertdialog"`, e.g. the store's same-name question) is revealed like an alert.
    const ALERT = '[role="alert"], [role="alertdialog"]';
    const isAlert = (node: Node): node is Element => node instanceof Element && node.matches(ALERT);
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          const field = record.target as Element;
          if (field === document.activeElement && field.getAttribute("aria-invalid") === "true") {
            reveal(field);
            return;
          }
          continue;
        }
        for (const node of record.addedNodes) {
          const alert = isAlert(node) ? node : node instanceof Element ? node.querySelector(ALERT) : null;
          if (alert) {
            revealAlert(alert);
            focusFirstAction(alert);
            return;
          }
        }
      }
    });
    observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-invalid"] });
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.getAttribute("aria-invalid") === "true") {
        reveal(event.target);
      }
    };
    body.addEventListener("focusin", onFocusIn);
    return () => {
      observer.disconnect();
      body.removeEventListener("focusin", onFocusIn);
    };
  }, [bodyRef, hasBody]);
}

/**
 * Label above, control, help + error below (§E.4 `WizardField`) — `Field`'s label-left layout
 * does not fit a form. The control gets `id`, `aria-invalid` and `aria-describedby` from here.
 */
export function WizardField({
  id,
  label,
  required,
  help,
  error,
  warning,
  errorAnchor,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  help?: ReactNode;
  error?: string | null;
  warning?: ReactNode;
  /** The field the step's alert block is about: revealing that alert keeps this field in sight too. */
  errorAnchor?: boolean;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }) => ReactNode;
}) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : null, error ? errorId : null, warning ? `${id}-warn` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div data-wizard-field="" data-wizard-error-anchor={errorAnchor ? "" : undefined} className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-[var(--conn-critical)]">
            *
          </span>
        )}
      </label>
      {children({ id, "aria-invalid": Boolean(error), "aria-describedby": describedBy || undefined })}
      {help && (
        <p id={helpId} className="text-sm text-muted-foreground">
          {help}
        </p>
      )}
      {warning && (
        <p id={`${id}-warn`} className="text-sm text-[var(--conn-caution-fg)]">
          {warning}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-[var(--conn-critical)]">
          {error}
        </p>
      )}
    </div>
  );
}

/** One `aria-live` status line: ✓/⚠ + text, never colour alone (§E.6). */
export function StatusLine({ tone, children }: { tone: "muted" | "success" | "caution"; children: ReactNode }) {
  return (
    <p
      aria-live="polite"
      className={cn(
        "text-sm",
        tone === "muted" && "text-muted-foreground",
        tone === "success" && "text-[var(--conn-success-fg)]",
        tone === "caution" && "text-[var(--conn-caution-fg)]",
      )}
    >
      {children}
    </p>
  );
}
