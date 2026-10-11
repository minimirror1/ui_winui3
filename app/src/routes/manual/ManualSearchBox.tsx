import type { KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { SupportedLanguage } from "@/i18n";
import { searchManual, type SearchHit } from "@/manual/search";

/**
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
  const results: SearchHit[] = query.trim() ? searchManual(lang, query) : [];

  const goTo = (hit: SearchHit) => {
    navigate(`/manual/${hit.id}${hit.anchor ? `?h=${hit.anchor}` : ""}`);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onQueryChange("");
      return;
    }
    if (event.key === "Enter" && results.length > 0) {
      goTo(results[0]);
    }
  };

  return (
    <div>
      <input
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t("Manual_SearchPlaceholder")}
        aria-label={t("Manual_SearchPlaceholder")}
        className="w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 py-1 text-sm"
      />
      {query.trim() && (
        <ul className="mt-2 space-y-1">
          {results.length === 0 ? (
            <li className="px-2 py-1 text-xs text-[hsl(var(--muted-foreground))]">{t("Manual_SearchNoResults")}</li>
          ) : (
            results.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => goTo(hit)}
                  className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-[hsl(var(--muted))]"
                >
                  <div className="font-medium">{hit.title}</div>
                  <div className="truncate text-xs text-[hsl(var(--muted-foreground))]">{hit.snippet}</div>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
