import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { SupportedLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import { highlightFragments } from "@/manual/highlight";
import { searchHitPath, searchManual, type SearchHit } from "@/manual/search";

/** Text with the search terms wrapped in `<mark>` — fragments are plain strings rendered as React text. */
function Highlighted({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlightFragments(text, terms).map((fragment, i) =>
        fragment.match ? (
          <mark key={i} className="manual-search-mark">
            {fragment.text}
          </mark>
        ) : (
          fragment.text
        ),
      )}
    </>
  );
}

/**
 * Combobox: ↑/↓ move the active result, Enter opens it (the first one by default), Escape clears.
 *
 * Escape clears the query and calls `preventDefault()` on the *React* keydown event — React's
 * delegated listener runs at the root container before any `document`-level keydown listener
 * (e.g. `shell/StopAllButton.tsx`'s global Escape handler, see `components/ui/menu.tsx`), so by
 * the time that listener sees the same keystroke, `event.defaultPrevented` is already true and it
 * does not also open the stop-all confirm dialog.
 */
export function ManualSearchBox({
  lang,
  query,
  onQueryChange,
}: {
  lang: SupportedLanguage;
  query: string;
  onQueryChange: (query: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const listId = useId();
  const results = useMemo(() => searchManual(lang, query), [lang, query]);
  const [activeIndex, setActiveIndex] = useState(0);
  const open = query.trim() !== "";
  const optionId = (index: number) => `${listId}-option-${index}`;

  useEffect(() => setActiveIndex(0), [results]);

  useEffect(() => {
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionId only depends on listId
  }, [activeIndex]);

  const goTo = (hit: SearchHit) => navigate(searchHitPath(hit, query));

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onQueryChange("");
      return;
    }
    if (results.length === 0) {
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (index + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      goTo(results[Math.min(activeIndex, results.length - 1)]);
    }
  };

  const suggestions = t("Manual_SearchSuggestions").split("|");

  return (
    <div>
      <input
        type="search"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results.length > 0 ? optionId(activeIndex) : undefined}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t("Manual_SearchPlaceholder")}
        aria-label={t("Manual_SearchPlaceholder")}
        className="w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 py-1 text-sm"
      />
      {open && results.length === 0 && (
        <div role="status" className="mt-2 px-2 text-xs text-[hsl(var(--muted-foreground))]">
          <p className="text-sm font-medium text-[hsl(var(--foreground))]">{t("Manual_SearchNoResults")}</p>
          <p className="mt-1">{t("Manual_SearchNoResultsHint")}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => onQueryChange(suggestion)}
                className="rounded-full border border-[hsl(var(--border))] px-2 py-0.5 text-xs text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))]"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}
      {open && results.length > 0 && (
        <>
          <p role="status" className="mt-2 px-2 text-xs text-[hsl(var(--muted-foreground))]">
            {t("Manual_SearchResultCount", { count: results.length })}
            {results.every((hit) => hit.viaOtherLang) && (
              <span className="mt-1 block">{t("Manual_SearchOtherLangHint")}</span>
            )}
          </p>
          <ul id={listId} role="listbox" aria-label={t("Manual_SearchResultsLabel")} className="mt-1 space-y-1">
            {results.map((hit, index) => (
              <li
                key={hit.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                onClick={() => goTo(hit)}
                onMouseMove={() => setActiveIndex(index)}
                className={cn(
                  "cursor-pointer rounded px-2 py-1 text-sm",
                  index === activeIndex && "bg-[hsl(var(--muted))] ring-1 ring-[hsl(var(--primary))]",
                )}
              >
                <div className="font-medium">
                  <Highlighted text={hit.title} terms={hit.terms} />
                </div>
                {hit.heading && (
                  <div className="truncate text-xs text-[hsl(var(--primary))]">
                    § <Highlighted text={hit.heading} terms={hit.terms} />
                  </div>
                )}
                <div className="line-clamp-2 text-xs text-[hsl(var(--muted-foreground))]">
                  <Highlighted text={hit.snippet} terms={hit.terms} />
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-1 px-2 text-[11px] text-[hsl(var(--muted-foreground))]">{t("Manual_SearchKeyHint")}</p>
        </>
      )}
    </div>
  );
}
