import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { SupportedLanguage } from "@/i18n";
import { cn } from "@/lib/cn";
import { getAllTopics } from "@/manual/loader";
import { buildManifest } from "@/manual/manifest";
import type { TocNode } from "@/manual/toc";
import { ManualTree } from "./ManualTree";
import { ManualSearchBox } from "./ManualSearchBox";
import { ManualHeadingToc } from "./ManualHeadingToc";

const NARROW_THRESHOLD_PX = 720;
// AppShell's nav rail (w-48 = 192px) plus <main>'s padding (p-4, 16px each side) — chrome outside
// the manual route's own content area, subtracted before comparing against NARROW_THRESHOLD_PX.
const CHROME_WIDTH_PX = 224;

function isNarrowWidth(): boolean {
  return window.innerWidth - CHROME_WIDTH_PX < NARROW_THRESHOLD_PX;
}

function useIsNarrow(): boolean {
  const [isNarrow, setIsNarrow] = useState(isNarrowWidth);
  useEffect(() => {
    const onResize = () => setIsNarrow(isNarrowWidth());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return isNarrow;
}

export interface ManualShellHeadingToc {
  nodes: TocNode[];
  activeId: string | null;
  onSelect: (id: string) => void;
}

/**
 * Left pane (search, 색인 link, topic tree, current topic's heading TOC) + right pane (`children`).
 * Under ~720px of content width the left pane collapses behind a toggle button.
 */
export function ManualShell({
  lang,
  currentTopicId,
  headingToc,
  contentRef,
  children,
}: {
  lang: SupportedLanguage;
  currentTopicId: string | null;
  headingToc?: ManualShellHeadingToc;
  /** Attached to the scrollable content pane, so a page (e.g. `ManualTopicPage`) can reset scroll on topic change. */
  contentRef?: RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const isNarrow = useIsNarrow();
  const [navOpen, setNavOpen] = useState(() => !isNarrowWidth());
  const [query, setQuery] = useState("");

  useEffect(() => {
    setNavOpen(!isNarrow);
  }, [isNarrow]);

  const manifest = buildManifest(getAllTopics(lang));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {isNarrow && (
        <button
          type="button"
          onClick={() => setNavOpen((open) => !open)}
          aria-expanded={navOpen}
          className="mb-2 inline-flex w-fit items-center gap-1.5 self-start rounded-md border border-[hsl(var(--border))] px-2 py-1 text-xs"
        >
          {t("Manual_ToggleNav")}
        </button>
      )}
      <div className="flex min-h-0 flex-1 gap-4">
        {navOpen && (
          <nav
            aria-label={t("TitleBar_Manual")}
            className={cn(
              "flex w-60 shrink-0 flex-col gap-3 overflow-y-auto",
              isNarrow &&
                "absolute z-10 max-h-[80%] w-72 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-3 text-[hsl(var(--foreground))] shadow-lg",
            )}
          >
            <ManualSearchBox lang={lang} query={query} onQueryChange={setQuery} />
            <Link to="/manual-index" className="px-2 text-sm text-[hsl(var(--primary))] hover:underline">
              {t("Manual_IndexLink")}
            </Link>
            {!query.trim() && <ManualTree manifest={manifest} currentTopicId={currentTopicId} />}
            {headingToc && headingToc.nodes.length > 0 && (
              <ManualHeadingToc
                nodes={headingToc.nodes}
                activeId={headingToc.activeId}
                onSelect={headingToc.onSelect}
              />
            )}
          </nav>
        )}
        <div ref={contentRef} data-testid="manual-scroll-container" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </div>
      </div>
    </div>
  );
}
