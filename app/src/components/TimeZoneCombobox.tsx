import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { searchTimeZones, timeZoneLabel, type TimeZoneSuggestion } from "@/lib/regionSearch";

/** Rows rendered at once; typing narrows the rest down. */
const MAX_VISIBLE = 50;

export interface TimeZoneComboboxProps {
  /** The selected IANA zone id. */
  value: string;
  /** A zone was picked (click / Enter). Never called while the user is only typing. */
  onChange: (timeZoneId: string) => void;
  /** Its zones are listed first (blank query and ties). */
  currentCountry?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Overrides the wrapper's default width. */
  className?: string;
}

/**
 * Type-to-search time-zone picker over the PING catalog (`lib/time.ts`), matched by country (Korean,
 * English, code, alias — typing just "미국" lists every US zone), city (Korean or English), IANA id
 * or offset ("UTC+9"); see `lib/regionSearch.ts`. Closed, the box shows the selected zone's label
 * ("대한민국 · 서울 (UTC+9)"); focusing selects it so typing replaces it.
 *
 * Same ARIA 1.2 combobox pattern as `CountryCodeInput`: ↑/↓/Home/End move the highlight (focus stays
 * in the input, `aria-activedescendant` points at it), Enter picks it — or the first match when
 * nothing is highlighted — and Escape closes the list and restores the label, stopping propagation
 * only while the list is open. Leaving the box without picking keeps the old zone.
 */
export function TimeZoneCombobox({
  value,
  onChange,
  currentCountry,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  className,
}: TimeZoneComboboxProps) {
  const { t, i18n } = useTranslation();
  const listboxId = useId();
  const hintId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  // `null` while the box shows the selected zone's label rather than the user's search text.
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const language = i18n.language;
  const selectedLabel = useMemo(() => timeZoneLabel(value, language, new Date()) ?? value, [value, language]);
  const matches = useMemo(
    () => (open ? searchTimeZones(query ?? "", { language, currentCountry, now: new Date() }) : []),
    [open, query, language, currentCountry],
  );
  const visible = matches.slice(0, MAX_VISIBLE);
  const hidden = matches.length - visible.length;
  const activeOption = open ? visible[activeIndex] : undefined;
  const optionId = (index: number) => `${listboxId}-${index}`;

  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    // Inside a scrolling container bring the whole popup into view as it opens.
    if (open) {
      listRef.current?.parentElement?.scrollIntoView?.({ block: "nearest" });
    }
  }, [open]);

  const close = () => {
    setOpen(false);
    setActiveIndex(-1);
    setQuery(null);
  };

  const pick = (suggestion: TimeZoneSuggestion) => {
    close();
    onChange(suggestion.timeZoneId);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = visible.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
        return;
      }
      if (last < 0) {
        return;
      }
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex(activeIndex < 0 ? (step === 1 ? 0 : last) : (activeIndex + step + last + 1) % (last + 1));
    } else if ((event.key === "Home" || event.key === "End") && open && last >= 0) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : last);
    } else if (event.key === "Enter" && open) {
      const target = activeOption ?? (query?.trim() ? visible[0] : undefined);
      if (target) {
        event.preventDefault();
        pick(target);
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  return (
    <div className={cn("relative w-80", className)}>
      <Input
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOption ? optionId(activeIndex) : undefined}
        aria-describedby={[describedBy, open && (hidden > 0 || visible.length === 0) && hintId].filter(Boolean).join(" ") || undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("TimeZoneCombobox_Placeholder")}
        title={selectedLabel}
        className="w-full"
        value={query ?? selectedLabel}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={close}
        onClick={() => setOpen(true)}
        onKeyDown={handleKeyDown}
      />

      {open && (
        <div
          // Keep focus in the input while an option is pressed, so the click lands before any blur.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute right-0 z-20 mt-1 w-96 rounded-md border border-border bg-background text-foreground shadow-lg"
        >
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={t("TimeZoneCombobox_ListLabel")}
            className="max-h-64 overflow-y-auto py-1"
          >
            {visible.map((suggestion, index) => (
              <li
                key={suggestion.timeZoneId}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                title={suggestion.timeZoneId}
                onClick={() => pick(suggestion)}
                // Same highlight as CountryCodeInput: the outline carries the arrow-key cue.
                className={cn(
                  "cursor-pointer px-2 py-1 text-sm",
                  index === activeIndex &&
                    "bg-muted outline-2 -outline-offset-2 outline-primary",
                  suggestion.timeZoneId === value && "font-semibold",
                )}
              >
                {suggestion.label}
              </li>
            ))}
          </ul>
          {(hidden > 0 || visible.length === 0) && (
            <p id={hintId} className="border-t border-border px-2 py-1.5 text-xs text-muted-foreground">
              {visible.length === 0 ? t("RegionSearch_NoMatch") : t("RegionSearch_MoreHint", { n: hidden })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
