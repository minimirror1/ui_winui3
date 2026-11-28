import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ManualGuideSlots } from "@/components/manual/ManualGuideSlots";
import { getFirstTopicId } from "@/manual";
import { getAllTopics, getTopic, type Topic } from "@/manual/loader";
import { buildManifest, flattenManifest } from "@/manual/manifest";
import { highlightInElement } from "@/manual/domHighlight";
import { renderTopic } from "@/manual/render";
import { followSamePageAnchor } from "@/manual/samePageAnchor";
import { highlightTermsForTopic } from "@/manual/search";
import { buildToc } from "@/manual/toc";
import { useManualLang } from "@/manual/useManualLang";
import type { SupportedLanguage } from "@/i18n";
import { ManualShell } from "./ManualShell";

export default function ManualTopicPage() {
  const { topicId = "" } = useParams();
  const lang = useManualLang();
  const topic = getTopic(lang, topicId);

  if (!topic) {
    return <Navigate to={`/manual/${getFirstTopicId(lang) ?? ""}`} replace />;
  }
  return <ManualTopicView topic={topic} lang={lang} />;
}

function ManualTopicView({ topic, lang }: { topic: Topic; lang: SupportedLanguage }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const anchor = searchParams.get("h");
  const query = searchParams.get("q") ?? "";
  const location = useLocation();
  const [activeId, setActiveId] = useState<string | null>(null);
  // The location a "turn off highlighting" click dismissed — any new navigation highlights again (if it carries ?q=).
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);

  const rendered = useMemo(() => renderTopic(topic.body, lang, topic.title), [topic.body, lang, topic.title]);
  const toc = useMemo(() => buildToc(rendered.headings), [rendered.headings]);
  const flat = useMemo(() => flattenManifest(buildManifest(getAllTopics(lang))), [lang]);
  const index = flat.findIndex((item) => item.id === topic.id);
  const highlightTerms = useMemo(
    () => (query && dismissedKey !== location.key ? highlightTermsForTopic(lang, query, topic.id) : []),
    [query, dismissedKey, location.key, lang, topic.id],
  );
  const prev = index > 0 ? flat[index - 1] : undefined;
  const next = index >= 0 && index < flat.length - 1 ? flat[index + 1] : undefined;

  // jsdom has no IntersectionObserver — guarded so the page still mounts in tests.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      return;
    }
    const elements = rendered.headings
      .map((heading) => document.getElementById(heading.id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (visible) {
          setActiveId(visible.target.id);
        }
      },
      { rootMargin: "-10% 0px -80% 0px" },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [rendered.headings]);

  // Switching topics must land at the top of the new article, not wherever the previous one left
  // the scroll container — unless the link that brought us here points at a specific heading.
  // A jump to a heading also flashes it briefly, so the eye lands on the right section. Keyed on
  // `location.key` so picking the same search result twice scrolls again.
  useEffect(() => {
    if (anchor) {
      const heading = document.getElementById(anchor);
      heading?.scrollIntoView({ block: "start" });
      if (!heading) {
        return;
      }
      heading.classList.add("manual-heading-flash");
      const timer = window.setTimeout(() => heading.classList.remove("manual-heading-flash"), 2000);
      return () => {
        window.clearTimeout(timer);
        heading.classList.remove("manual-heading-flash");
      };
    }
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [anchor, topic.id, location.key]);

  useEffect(() => {
    if (!proseRef.current || highlightTerms.length === 0) {
      return;
    }
    return highlightInElement(proseRef.current, highlightTerms);
  }, [rendered.html, highlightTerms]);

  const handleBodyClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-manual-link]");
    if (!link) {
      followSamePageAnchor(event);
      return;
    }
    event.preventDefault();
    const id = link.dataset.manualLink;
    const linkAnchor = link.dataset.manualAnchor;
    navigate(`/manual/${id}${linkAnchor ? `?h=${linkAnchor}` : ""}`);
  };

  return (
    <ManualShell
      lang={lang}
      currentTopicId={topic.id}
      headingToc={{ nodes: toc, activeId, onSelect: (id) => navigate(`/manual/${topic.id}?h=${id}`) }}
      contentRef={contentRef}
    >
      <article>
        <h1 className="text-lg font-semibold">{topic.title}</h1>
        {topic.since && (
          <span className="mt-1 inline-block rounded bg-[hsl(var(--muted))] px-2 py-0.5 text-xs text-[hsl(var(--muted-foreground))]">
            {t("Manual_SinceBadge", { version: topic.since })}
          </span>
        )}
        {topic.firmware && (
          <p className="mt-2 rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
            <strong>{t("Manual_FirmwareNoteLabel")}:</strong> {topic.firmware}
          </p>
        )}
        {/* Sticky, so the switch stays in reach after a jump scrolls the article down to a section. */}
        {highlightTerms.length > 0 && (
          <div
            role="status"
            className="sticky top-0 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--muted))] px-3 py-1.5 text-xs shadow-sm"
          >
            <span>{t("Manual_HighlightActive", { query })}</span>
            <button
              type="button"
              onClick={() => setDismissedKey(location.key)}
              className="rounded border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 py-0.5 hover:bg-[hsl(var(--muted))]"
            >
              {t("Manual_HighlightOff")}
            </button>
          </div>
        )}
        <div ref={proseRef} className="manual-prose mt-4" onClick={handleBodyClick} dangerouslySetInnerHTML={{ __html: rendered.html }} />
        <ManualGuideSlots containerRef={proseRef} html={rendered.html} lang={lang} />
        <nav className="mt-6 flex justify-between border-t border-[hsl(var(--border))] pt-3 text-sm">
          {prev ? (
            <Link to={`/manual/${prev.id}`} className="text-[hsl(var(--primary))] hover:underline">
              ← {t("Manual_Prev")}: {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link to={`/manual/${next.id}`} className="text-[hsl(var(--primary))] hover:underline">
              {t("Manual_Next")}: {next.title} →
            </Link>
          )}
        </nav>
      </article>
    </ManualShell>
  );
}
