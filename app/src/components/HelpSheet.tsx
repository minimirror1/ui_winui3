import { useEffect, useMemo, useRef, type MouseEvent as ReactMouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Kbd } from "@/components/ui/kbd";
import { getTopic, renderTopic, useManualLang } from "@/manual";
import { followSamePageAnchor } from "@/manual/samePageAnchor";
import { useHelpStore } from "@/stores/helpStore";
import { ManualGuideSlots } from "./manual/ManualGuideSlots";
import { useLeaveGuard } from "./useLeaveGuard";

/**
 * Every keyboard shortcut the app actually handles (grep `keydown`/`onKeyDown` before adding one):
 * the three global ones (`useHelpHotkey`, `StopAllButton`, `useSpacePlayPause`), then the
 * screen-local ones (`ServerPane` Ctrl+Z, `WizardFrame` Alt+← / Esc, serial-monitor search Enter).
 */
const SHORTCUTS: ReadonlyArray<{ keys: string[]; labelKey: string }> = [
  { keys: ["F1"], labelKey: "Help_Shortcuts_F1" },
  { keys: ["Esc"], labelKey: "Help_Shortcuts_Esc" },
  { keys: ["Space"], labelKey: "Help_Shortcuts_Space" },
  { keys: ["Ctrl", "Z"], labelKey: "Help_Shortcuts_CtrlZ" },
  { keys: ["Alt", "←"], labelKey: "Help_Shortcuts_WizardBack" },
  { keys: ["Esc"], labelKey: "Help_Shortcuts_WizardLater" },
  { keys: ["Enter"], labelKey: "Help_Shortcuts_SerialFind" },
];

/**
 * F1 / `?`'s contextual help popup — built on the shared `Dialog` (so Esc closes it the same way
 * as every other dialog, and `StopAllButton`/`useSpacePlayPause`'s own modal-dialog checks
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
  const anchor = useHelpStore((state) => state.anchor);
  const requestId = useHelpStore((state) => state.requestId);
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
  // previous content's focused link happened to be — see M7. Opened at an anchor, the sheet instead
  // scrolls to that heading and flashes it, like the manual page's `?h=`; `requestId` makes a repeat
  // open of the same topic + anchor do it again. The heading is looked up inside the sheet body,
  // not through `document`, where the manual page can hold a heading with the same id.
  useEffect(() => {
    const body = scrollRef.current;
    if (!topicId || !body) {
      return;
    }
    const heading = anchor
      ? Array.from(body.querySelectorAll<HTMLElement>("[id]")).find((element) => element.id === anchor)
      : undefined;
    if (!heading) {
      body.scrollTop = 0;
      return;
    }
    heading.scrollIntoView({ block: "start" });
    heading.classList.add("manual-heading-flash");
    const timer = window.setTimeout(() => heading.classList.remove("manual-heading-flash"), 2000);
    return () => {
      window.clearTimeout(timer);
      heading.classList.remove("manual-heading-flash");
    };
  }, [topicId, anchor, requestId]);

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
    <Dialog open={topic !== undefined} onOpenChange={(open) => !open && close()} initialFocusRef={headingRef} size="lg">
      {topic && rendered && (
        <>
          <DialogHeader>
            <DialogTitle ref={headingRef} tabIndex={-1}>
              {topic.title}
            </DialogTitle>
            {topic.since && (
              <span className="inline-block rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {t("Manual_SinceBadge", { version: topic.since })}
              </span>
            )}
            {topic.firmware && (
              <p className="rounded border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm text-[var(--conn-caution-fg)]">
                <strong>{t("Manual_FirmwareNoteLabel")}:</strong> {topic.firmware}
              </p>
            )}
            <p className="text-sm text-muted-foreground">{topic.summary}</p>
          </DialogHeader>

          <DialogBody
            ref={scrollRef}
            className="manual-prose"
            onClick={handleBodyClick}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
          <ManualGuideSlots containerRef={scrollRef} html={rendered.html} lang={lang} />

          {/* Outside the scrolling body, so it stays reachable; collapsed by default so an open list
              does not eat the body's height on a short window. */}
          <Disclosure summary={t("Help_Shortcuts_Title")} className="mt-3 shrink-0 [&>button]:text-xs">
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {SHORTCUTS.map(({ keys, labelKey }) => (
                <div key={labelKey} className="contents">
                  <dt className="flex items-start gap-0.5 whitespace-nowrap">
                    {keys.map((key, index) => (
                      <span key={key} className="inline-flex items-center gap-0.5">
                        {index > 0 && <span aria-hidden="true">+</span>}
                        <Kbd>{key}</Kbd>
                      </span>
                    ))}
                  </dt>
                  <dd>{t(labelKey)}</dd>
                </div>
              ))}
            </dl>
          </Disclosure>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => leaveTo(`/manual/${topic.id}${anchor ? `?h=${encodeURIComponent(anchor)}` : ""}`)}
            >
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
