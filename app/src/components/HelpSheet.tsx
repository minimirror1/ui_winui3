import { useEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getTopic, renderTopic, useManualLang } from "@/manual";
import { followSamePageAnchor } from "@/manual/samePageAnchor";
import { useHelpStore } from "@/stores/helpStore";
import { ManualGuideSlots } from "./manual/ManualGuideSlots";
import { useLeaveGuard } from "./useLeaveGuard";

/**
 * F1 / `?`'s contextual help popup — built on the shared `Dialog` (so Esc closes it the same way
 * as every other dialog, and `StopAllButton`/`useSpacePlayPause`'s own `[role="dialog"]` checks
 * already treat it like any other open dialog). Mounted once in `AppShell`; `useHelpStore` is
 * what both F1 (`useHelpHotkey`) and every page's `?` (`HelpButton`) write to.
 *
 * Both ways the sheet leaves the page (a `manual:` link, "매뉴얼에서 열기") go through
 * `useLeaveGuard`, which asks first when the page holds unsaved edits. A bare `#anchor` link only
 * scrolls the sheet, so it never asks.
 */
export function HelpSheet() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const lang = useManualLang();
  const topicId = useHelpStore((state) => state.topicId);
  const close = useHelpStore((state) => state.close);
  const topic = topicId ? getTopic(lang, topicId) : undefined;
  const { guardLeave, leaveDialog } = useLeaveGuard();

  const leaveTo = (path: string) =>
    guardLeave(() => {
      close();
      navigate(path);
    });

  const rendered = useMemo(() => (topic ? renderTopic(topic.body, lang, topic.title) : null), [topic, lang]);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Reopening (or switching topics while open) must not leave the sheet scrolled to wherever the
  // previous content's focused link happened to be — see M7.
  useEffect(() => {
    if (topicId && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [topicId]);

  const handleBodyClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("[data-manual-link]");
    if (!link) {
      followSamePageAnchor(event);
      return;
    }
    event.preventDefault();
    const id = link.dataset.manualLink;
    const anchor = link.dataset.manualAnchor;
    leaveTo(`/manual/${id}${anchor ? `?h=${anchor}` : ""}`);
  };

  return (
    <Dialog open={topic !== undefined} onOpenChange={(open) => !open && close()} initialFocusRef={headingRef}>
      {topic && rendered && (
        <>
          <DialogHeader>
            <DialogTitle ref={headingRef} tabIndex={-1}>
              {topic.title}
            </DialogTitle>
            {topic.since && (
              <span className="inline-block rounded bg-[hsl(var(--muted))] px-2 py-0.5 text-xs text-[hsl(var(--muted-foreground))]">
                {t("Manual_SinceBadge", { version: topic.since })}
              </span>
            )}
            {topic.firmware && (
              <p className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
                <strong>{t("Manual_FirmwareNoteLabel")}:</strong> {topic.firmware}
              </p>
            )}
            <p className="text-sm text-[hsl(var(--muted-foreground))]">{topic.summary}</p>
          </DialogHeader>

          <div
            ref={scrollRef}
            className="manual-prose max-h-[70vh] overflow-y-auto"
            onClick={handleBodyClick}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
          <ManualGuideSlots containerRef={scrollRef} html={rendered.html} lang={lang} />

          <p className="mt-3 text-xs text-[hsl(var(--muted-foreground))]">{t("Help_F1Hint")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => leaveTo(`/manual/${topic.id}`)}>
              {t("Help_OpenInManual")}
            </Button>
            <Button onClick={() => close()}>{t("Help_Close")}</Button>
          </DialogFooter>
          {/* A dialog of its own: it portals to the body, over this one. */}
          {leaveDialog}
        </>
      )}
    </Dialog>
  );
}
