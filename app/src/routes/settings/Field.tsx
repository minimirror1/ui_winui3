import { Children, cloneElement, isValidElement, useId, type ReactNode } from "react";

/**
 * A `tk:SettingsCard`-style label/control row, shared by every settings section. `label` renders
 * as a real `<label htmlFor>` (not a plain `<span>`) so clicking it reaches the control; when the
 * control is a single element and the caller doesn't pass `htmlFor` explicitly, the generated id
 * is cloned onto it automatically. Multi-element children (e.g. a `<div>`-wrapped pair of inputs)
 * are left untouched — pass `htmlFor` yourself, pointing at an id you set on the real control, if
 * that field needs a working label (never point it at a wrapping `<div>`).
 */
export function Field({
  label,
  children,
  description,
  htmlFor,
}: {
  label: string;
  children: ReactNode;
  description?: string;
  htmlFor?: string;
}) {
  const generatedId = useId();
  const id = htmlFor ?? generatedId;
  const control =
    htmlFor === undefined &&
    Children.count(children) === 1 &&
    isValidElement<{ id?: string }>(children)
      ? cloneElement(children, { id })
      : children;

  return (
    <div className="flex items-center justify-between gap-4">
      {/* `break-keep`: Korean wraps at spaces, not mid-word; the text column takes the free width. */}
      <div className="min-w-0 flex-1 break-keep">
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {description && (
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{description}</p>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}
