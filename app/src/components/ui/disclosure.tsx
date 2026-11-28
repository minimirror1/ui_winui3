import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

/**
 * Collapsed section — `button[aria-expanded]` + conditional render rather than `<details>`, so
 * children are not mounted while closed (no jsdom `<details>` toggle semantics to rely on, and a
 * closed advanced section does not pay for its contents' effects/queries).
 */
export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  className,
}: {
  summary: string;
  children: ReactNode;
  defaultOpen?: boolean;
  /** Controlled mode: pass `open` + `onOpenChange` when the owner must open it (e.g. to focus a field inside). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const contentId = useId();

  return (
    <section className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 text-left text-sm font-semibold"
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={cn("transition-transform", open && "rotate-90")}
        />
        {summary}
      </button>
      {open && <div id={contentId}>{children}</div>}
    </section>
  );
}
