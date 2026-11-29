import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Check as CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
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
  const descriptionId = useId();
  const single = mode === "keyOnly" || mode === "devicesOnly";
  const number = single ? null : stepNumber(step);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  useRevealErrors(bodyRef, Boolean(children));
  const moreBelow = useMoreBelow(bodyRef, Boolean(children));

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
    // Centered card with fixed top padding, so steps of different heights do not jump. A short step hugs its content; a
    // tall one is capped to the shell's free height (14rem ≈ title bar + 설정 title/tabs + main's and this box's padding),
    // so progress, title and footer stay on screen and only the step body scrolls inside the card.
    <div className="mx-auto w-full max-w-3xl py-6" onKeyDown={onKeyDown}>
      <div className="flex max-h-[max(calc(100dvh-14rem),22rem)] flex-col rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-sm">
        {number !== null && (
          <div className="flex shrink-0 items-start justify-between gap-4 rounded-t-xl border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.4)] px-6 py-4">
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                {t("RegWizard_ProgressText", {
                  n: number,
                  total: NUMBERED_STEPS.length,
                  name: t(`RegWizard_StepName_${step}`),
                })}
              </p>
              <Progress value={(number / NUMBERED_STEPS.length) * 100} />
              <ol aria-label={t("RegWizard_ProgressLabel")} className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {NUMBERED_STEPS.map((id, index) => {
                  const current = index + 1 === number;
                  const done = index + 1 < number;
                  return (
                    <li
                      key={id}
                      aria-current={current ? "step" : undefined}
                      className={cn(
                        "flex items-center gap-1",
                        current ? "font-semibold text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]",
                      )}
                    >
                      {done && <CheckIcon size={12} aria-hidden="true" />}
                      {t(`RegWizard_StepName_${id}`)}
                    </li>
                  );
                })}
              </ol>
            </div>
            {laterButton || (
              // Keeps the progress bar/stepper the same width when `나중에 하기` is absent (commit runner).
              <Button variant="ghost" size="sm" className="invisible shrink-0" aria-hidden="true" tabIndex={-1} disabled>
                {t("RegWizard_Later")}
              </Button>
            )}
          </div>
        )}

        <div className="flex min-h-0 flex-col gap-5 p-6">
          <div className="flex shrink-0 items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1">
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold" aria-describedby={description ? descriptionId : undefined}>
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="text-sm text-[hsl(var(--muted-foreground))]">
                  {description}
                </p>
              )}
            </div>
            {/* Without a progress header (intro, single-screen modes) the button sits beside the title. */}
            {number === null && laterButton}
          </div>

          {/* The negative margins + padding keep focus rings and the scrollbar off the clipping edge. */}
          {children && (
            <div className="relative flex min-h-0 flex-col">
              <div ref={bodyRef} data-wizard-body="" className="-mx-6 -my-1 min-h-0 space-y-4 overflow-y-auto px-6 py-1">
                {children}
              </div>
              {/* "More below" fade over the body's bottom edge, clear of the scrollbar in the right padding. */}
              {moreBelow && (
                <div
                  data-wizard-more=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 -bottom-1 h-8 bg-linear-to-t from-[hsl(var(--card))] to-[hsl(var(--card)/0)]"
                />
              )}
            </div>
          )}

          {(primary || onBack || secondary) && (
            <div className="flex shrink-0 items-center gap-2 border-t border-[hsl(var(--border))] pt-4">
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
 * scrolls only as far as needed; the card fits the window, so the page itself does not move.
 */
function useRevealErrors(bodyRef: RefObject<HTMLDivElement | null>, hasBody: boolean) {
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      return;
    }
    // jsdom has no `scrollIntoView`.
    const reveal = (el: Element) => (el.closest("[data-wizard-field]") ?? el).scrollIntoView?.({ block: "nearest" });
    const isAlert = (node: Node): node is Element => node instanceof Element && node.getAttribute("role") === "alert";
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
          const alert = isAlert(node) ? node : node instanceof Element ? node.querySelector('[role="alert"]') : null;
          if (alert) {
            reveal(alert);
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
 * Whether the step body has content below its visible area: re-checked on scroll, when the body or
 * one of its direct children resizes (jsdom has no `ResizeObserver`), and when a child comes or goes.
 */
function useMoreBelow(bodyRef: RefObject<HTMLDivElement | null>, hasBody: boolean) {
  const [moreBelow, setMoreBelow] = useState(false);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) {
      setMoreBelow(false);
      return;
    }
    // A few pixels of slack: fractional scroll positions rarely reach the exact bottom.
    const update = () => setMoreBelow(body.scrollHeight - body.clientHeight - body.scrollTop > 4);
    update();
    body.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    const observeAll = () => {
      resize?.observe(body);
      for (const child of body.children) {
        resize?.observe(child);
      }
    };
    observeAll();
    // A new step's content, or a block shown/hidden at the top level.
    const added = new MutationObserver(() => {
      observeAll();
      update();
    });
    added.observe(body, { childList: true });
    return () => {
      body.removeEventListener("scroll", update);
      resize?.disconnect();
      added.disconnect();
    };
  }, [bodyRef, hasBody]);
  return moreBelow;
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
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  help?: ReactNode;
  error?: string | null;
  warning?: ReactNode;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }) => ReactNode;
}) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [help ? helpId : null, error ? errorId : null, warning ? `${id}-warn` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div data-wizard-field="" className="space-y-1">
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
        <p id={helpId} className="text-sm text-[hsl(var(--muted-foreground))]">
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
        tone === "muted" && "text-[hsl(var(--muted-foreground))]",
        tone === "success" && "text-[var(--conn-success-fg)]",
        tone === "caution" && "text-[var(--conn-caution-fg)]",
      )}
    >
      {children}
    </p>
  );
}
