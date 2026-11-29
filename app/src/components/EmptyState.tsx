import { useId, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  primaryAction?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  tips?: string[];
}

/**
 * Empty-state block (Apple HIG: say why it is empty, offer one clear next step, keep guidance
 * brief). A labelled `<section>` with an `<h2>` title — every page using it has its own `<h1>`.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  primaryAction,
  secondaryAction,
  tips,
}: EmptyStateProps) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col items-center gap-3 rounded-lg border border-[hsl(var(--border))] p-6 text-center"
    >
      <Icon size={32} aria-hidden="true" className="text-[hsl(var(--muted-foreground))]" />
      <h2 id={titleId} className="text-base font-semibold">
        {title}
      </h2>
      {description && (
        <p className="max-w-prose text-sm text-[hsl(var(--muted-foreground))]">{description}</p>
      )}
      {(primaryAction || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {primaryAction && <Button onClick={primaryAction.onClick}>{primaryAction.label}</Button>}
          {secondaryAction && (
            <Button variant="ghost" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          )}
        </div>
      )}
      {tips && tips.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-left text-sm text-[hsl(var(--muted-foreground))]">
          {tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
