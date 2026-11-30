import { useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { ManualLanguage } from "@/i18n";
import { getGuide, toGuideLanguage } from "@/manual/guides";
import { AnnotatedImage } from "./AnnotatedImage";

/**
 * Mounts an `AnnotatedImage` into every `[data-manual-guide]` slot `renderTopic` left in the
 * container's raw HTML. Re-scans whenever `html` changes (React replaces the slots then).
 */
export function ManualGuideSlots({
  containerRef,
  html,
  lang,
}: {
  containerRef: RefObject<HTMLElement | null>;
  html: string;
  lang: ManualLanguage;
}) {
  const [slots, setSlots] = useState<HTMLElement[]>([]);

  useLayoutEffect(() => {
    const root = containerRef.current;
    setSlots(root ? Array.from(root.querySelectorAll<HTMLElement>("[data-manual-guide]")) : []);
  }, [containerRef, html]);

  return (
    <>
      {slots.map((slot, i) => {
        const { guide } = getGuide(slot.dataset.manualGuide ?? "");
        return guide ? createPortal(<AnnotatedImage guide={guide} lang={toGuideLanguage(lang)} />, slot, `${i}-${guide.id}`) : null;
      })}
    </>
  );
}
