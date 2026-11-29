import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

/**
 * Minimal `role="menu"` popup (no Radix dep, matches `components/ui/dialog.tsx`/`switch.tsx`).
 * Escape closes, refocuses the trigger, and calls `preventDefault()` on the *React* keydown event
 * — React's delegated listener runs at the root container before any `document`-level keydown
 * listener (e.g. `shell/StopAllButton.tsx`'s global Escape handler), so by the time that listener
 * sees the same keystroke, `event.defaultPrevented` is already true and it does not also open the
 * stop-all confirm dialog.
 *
 * Selecting an item and clicking outside also return focus to the trigger (an outside click only
 * when the clicked element didn't take focus), so a Dialog opened from an item restores focus there.
 */
export function Menu({
  label,
  items,
  triggerVariant = "outline",
}: {
  label: string;
  items: MenuItem[];
  /** The "⋯" button's look — `ghost` where a row of them would outweigh the controls beside them. */
  triggerVariant?: "outline" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const firstEnabledIndex = items.findIndex((item) => !item.disabled);
    itemRefs.current[firstEnabledIndex]?.focus();
  }, [open, items]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        // The clicked element takes focus itself if it can; if it can't, focus would be left on
        // <body> (the focused item just unmounted), so hand it back to the trigger once the
        // browser's own mousedown focus handling has run.
        window.setTimeout(() => {
          const active = document.activeElement;
          if ((active === null || active === document.body) && triggerRef.current?.isConnected) {
            triggerRef.current.focus();
          }
        });
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  const close = () => setOpen(false);

  const focusIndex = (fromIndex: number, direction: 1 | -1) => {
    const count = items.length;
    for (let step = 1; step <= count; step += 1) {
      const index = (fromIndex + direction * step + count) % count;
      if (!items[index]?.disabled) {
        itemRefs.current[index]?.focus();
        return;
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }

    const currentIndex = itemRefs.current.findIndex((el) => el === document.activeElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusIndex(currentIndex, 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusIndex(currentIndex, -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusIndex(-1, 1);
    } else if (event.key === "End") {
      event.preventDefault();
      focusIndex(0, -1);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <Button
        ref={triggerRef}
        type="button"
        variant={triggerVariant}
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </Button>

      {open && (
        <div
          role="menu"
          aria-label={label}
          onKeyDown={handleKeyDown}
          className={cn(
            "absolute right-0 top-full z-50 mt-1 min-w-[200px] space-y-0.5 rounded-lg",
            "border border-border bg-background p-1 text-foreground shadow-lg",
          )}
        >
          {items.map((item, index) => (
            <button
              key={item.label}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              onClick={() => {
                // Trigger first, then onSelect: a Dialog the item opens records
                // `document.activeElement` as its opener, and this item is about to unmount.
                close();
                triggerRef.current?.focus();
                item.onSelect();
              }}
              className={cn(
                "block w-full rounded-md px-2 py-1.5 text-left text-sm",
                "hover:bg-muted disabled:pointer-events-none disabled:opacity-50",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
