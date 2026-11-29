import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { parseCountryCode } from "@/lib/countries";
import { searchCountries, type CountrySuggestion } from "@/lib/regionSearch";

export interface CountryCodeInputProps {
  /** The text in the box. The host owns it so it can gate its own save/submit on it. */
  value: string;
  /** Every edit, already upper-cased — blank, half-typed, or not a code at all. */
  onChange: (value: string) => void;
  /**
   * A code was settled on after an edit: a suggestion picked (click / Enter), or a valid code left
   * in the box (Enter / blur). Only ever called with a code from the ISO 3166-1 list, upper-case —
   * an unknown code just shows the inline error. With `allowEmpty`, leaving the box blank commits
   * `""`.
   */
  onCommit?: (code: string) => void;
  /** Blank is a legitimate "nothing selected" (the server selector) rather than just unfinished. */
  allowEmpty?: boolean;
  id?: string;
  "aria-label"?: string;
  /** The host's help text id; announced alongside the inline error when one shows. */
  "aria-describedby"?: string;
  /**
   * Which edge of the box the (wider) suggestion list lines up with: `"end"` for a box at the
   * right of a settings row, `"start"` for one at the left of a scrolling card, where a list
   * overhanging to the left would be cut off.
   */
  listAlign?: "start" | "end";
}

/**
 * Type-to-search input over the ISO 3166-1 alpha-2 list (`lib/countries.ts`): type a code, part
 * of a Korean or English country name or an alias such as "USA" (`lib/regionSearch.ts`), pick from
 * the suggestions ("대한민국 / South Korea / KR"), or just type the code. Input is upper-cased as it is typed. Text that is not on the list shows an inline error
 * once no suggestion matches it or the list closes without a pick, and is never passed to
 * `onCommit`; blank shows no error — whether blank is acceptable is the
 * host's call (`allowEmpty`, or its own gate on `value`).
 *
 * An ARIA 1.2 combobox with a list popup: ↑/↓ move through the suggestions (focus stays in the
 * input, `aria-activedescendant` points at the highlighted one), Enter picks it, Escape closes the
 * list. Escape stops propagating while the list is open, so inside a dialog it closes the list
 * rather than the dialog.
 */
export function CountryCodeInput({
  value,
  onChange,
  onCommit,
  allowEmpty = false,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  listAlign = "end",
}: CountryCodeInputProps) {
  const { t, i18n } = useTranslation();
  const listboxId = useId();
  const errorId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  // Set by an edit, cleared by a commit: tabbing through the box without typing commits nothing.
  const editedRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [composing, setComposing] = useState(false);

  const suggestions = useMemo(() => searchCountries(value, i18n.language), [value, i18n.language]);
  const code = parseCountryCode(value);
  const listVisible = open && suggestions.length > 0;
  // Text that is not on the list is flagged once the user is no longer searching: while matching
  // suggestions are showing, a half-typed name is a search, not a mistake. The error appears when
  // nothing matches, or once the list closes (blur, Escape) without a pick. An IME that is
  // mid-syllable also gets a pass, since its text is not final.
  const showError = value.trim() !== "" && code === null && !composing && !listVisible;
  const activeOption = listVisible ? suggestions[activeIndex] : undefined;

  useEffect(() => {
    // jsdom has no `scrollIntoView`.
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    // Inside a scrolling container (the wizard body) bring the whole list into view as it opens.
    if (listVisible) {
      listRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [listVisible]);

  const closeList = () => {
    setOpen(false);
    setActiveIndex(-1);
  };

  /** Hands the box's content to the host — a valid code, or `""` when blank is allowed. */
  const commitText = () => {
    if (!editedRef.current) {
      return;
    }
    if (code !== null) {
      editedRef.current = false;
      onCommit?.(code);
    } else if (allowEmpty && value.trim() === "") {
      editedRef.current = false;
      onCommit?.("");
    }
  };

  const pick = (suggestion: CountrySuggestion) => {
    editedRef.current = false;
    onChange(suggestion.code);
    onCommit?.(suggestion.code);
    closeList();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (suggestions.length === 0) {
        return;
      }
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const last = suggestions.length - 1;
      const from = open ? activeIndex : -1;
      setOpen(true);
      setActiveIndex(from < 0 ? (step === 1 ? 0 : last) : (from + step + last + 1) % (last + 1));
    } else if (event.key === "Enter") {
      if (activeOption) {
        event.preventDefault();
        pick(activeOption);
      } else if (code !== null) {
        event.preventDefault();
        commitText();
        closeList();
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      closeList();
    }
  };

  return (
    <div className="relative w-56">
      <Input
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={listVisible}
        aria-controls={listVisible ? listboxId : undefined}
        aria-activedescendant={activeOption ? `${listboxId}-${activeOption.code}` : undefined}
        aria-invalid={showError}
        aria-describedby={[describedBy, showError ? errorId : undefined].filter(Boolean).join(" ") || undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={t("CountryCodeInput_Placeholder")}
        className="w-full"
        value={value}
        onChange={(event) => {
          editedRef.current = true;
          onChange(event.target.value.toUpperCase());
          setOpen(true);
          setActiveIndex(-1);
        }}
        onBlur={() => {
          commitText();
          closeList();
        }}
        onClick={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />

      {showError && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-[var(--conn-critical)]">
          {t("CountryCodeInput_Invalid")}
        </p>
      )}

      {listVisible && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={t("CountryCodeInput_ListLabel")}
          // Keep focus in the input while an option is pressed, so the click lands before any blur.
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "absolute z-20 mt-1 max-h-60 w-80 overflow-y-auto",
            listAlign === "start" ? "left-0" : "right-0",
            "rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] py-1 text-[hsl(var(--foreground))] shadow-lg",
          )}
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.code}
              id={`${listboxId}-${suggestion.code}`}
              role="option"
              aria-selected={index === activeIndex}
              onClick={() => pick(suggestion)}
              // Focus never leaves the input, so the highlighted row is the only cue for the arrow
              // keys. The --muted fill alone is ~1.1–1.3:1 against the list; the outline carries it
              // (and, unlike a box-shadow ring, survives forced-colors mode).
              className={cn(
                "cursor-pointer break-keep px-2 py-1 text-sm",
                index === activeIndex &&
                  "bg-[hsl(var(--muted))] outline-2 -outline-offset-2 outline-[hsl(var(--primary))]",
              )}
            >
              {suggestion.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
