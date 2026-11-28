import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { SupportedLanguage } from "@/i18n";
import type { Guide, GuideAnnotation } from "@/manual/guides";

/** Sizes in screen px — converted to image units so badges/labels look the same at any scale. */
const BADGE_RADIUS = 12;
const BADGE_FONT = 13;
const LABEL_FONT = 12;
const ARROW_HEAD = 12;

/** Image units per screen pixel of the rendered frame (1 until measured, e.g. in jsdom). */
function useUnitsPerPixel(ref: RefObject<HTMLElement | null>, naturalWidth: number): number {
  const [unitsPerPixel, setUnitsPerPixel] = useState(1);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const update = () => setUnitsPerPixel(element.clientWidth > 0 ? naturalWidth / element.clientWidth : 1);
    update();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, naturalWidth]);
  return unitsPerPixel;
}

function numberOf(annotation: GuideAnnotation): number | undefined {
  return "n" in annotation ? annotation.n : undefined;
}

function badgeAt(annotation: GuideAnnotation): [number, number] | undefined {
  switch (annotation.type) {
    case "box":
      return annotation.n === undefined ? undefined : [annotation.x, annotation.y];
    case "arrow":
      return annotation.n === undefined ? undefined : annotation.from;
    case "callout":
      return [annotation.x, annotation.y];
    default:
      return undefined;
  }
}

function Shape({
  annotation,
  k,
  lang,
  height,
}: {
  annotation: GuideAnnotation;
  k: number;
  lang: SupportedLanguage;
  height: number;
}) {
  switch (annotation.type) {
    case "box": {
      const { x, y, w, h, label } = annotation;
      return (
        <>
          <rect className="manual-guide-shape" x={x} y={y} width={w} height={h} rx={4 * k} fill="transparent" />
          {label && (
            <text
              className="manual-guide-label"
              // Below the box (a field's own caption usually sits above it), above when there's no room.
              x={x + 4 * k}
              y={y + h + (LABEL_FONT + 10) * k <= height ? y + h + (LABEL_FONT + 7) * k : y - 8 * k}
              fontSize={LABEL_FONT * k}
              strokeWidth={8 * k}
            >
              {label[lang]}
            </text>
          )}
        </>
      );
    }
    case "arrow": {
      const [x1, y1] = annotation.from;
      const [x2, y2] = annotation.to;
      const length = Math.hypot(x2 - x1, y2 - y1) || 1;
      const [ux, uy] = [(x2 - x1) / length, (y2 - y1) / length];
      const head = ARROW_HEAD * k;
      const [bx, by] = [x2 - ux * head, y2 - uy * head];
      const [px, py] = [-uy * head * 0.6, ux * head * 0.6];
      return (
        <>
          <line className="manual-guide-shape" x1={x1} y1={y1} x2={bx} y2={by} />
          <polygon
            className="manual-guide-arrowhead"
            points={`${x2},${y2} ${bx + px},${by + py} ${bx - px},${by - py}`}
          />
        </>
      );
    }
    case "underline":
      return (
        <line
          className="manual-guide-shape manual-guide-underline"
          x1={annotation.x}
          y1={annotation.y}
          x2={annotation.x + annotation.w}
          y2={annotation.y}
        />
      );
    default:
      return null;
  }
}

export interface AnnotatedImageProps {
  guide: Guide;
  lang: SupportedLanguage;
}

/**
 * A manual screenshot with an SVG overlay in the image's natural pixel coordinates (viewBox), so
 * the annotations scale with the responsive image and strokes stay crisp (non-scaling-stroke).
 * Numbered annotations and the steps list below share numbers; hovering or focusing either side
 * highlights the other. The overlay is aria-hidden — the steps carry the content for screen readers.
 */
export function AnnotatedImage({ guide, lang }: AnnotatedImageProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const k = useUnitsPerPixel(frameRef, guide.width);
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const maskId = `${baseId}-mask`;
  const stepsId = `${baseId}-steps`;
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const active = hovered ?? focused;

  const highlights = guide.annotations.filter((a) => a.type === "highlight");
  const hoverProps = (n: number | undefined) =>
    n === undefined
      ? {}
      : { onMouseEnter: () => setHovered(n), onMouseLeave: () => setHovered(null), "data-n": n };
  const stateProps = (n: number | undefined) => ({
    "data-active": n !== undefined && n === active ? "" : undefined,
  });

  const shapes: ReactNode[] = [];
  const badges: ReactNode[] = [];
  guide.annotations.forEach((annotation, i) => {
    if (annotation.type === "highlight") {
      return;
    }
    const n = numberOf(annotation);
    shapes.push(
      <g key={i} className="manual-guide-ann" data-type={annotation.type} {...hoverProps(n)} {...stateProps(n)}>
        <Shape annotation={annotation} k={k} lang={lang} height={guide.height} />
      </g>,
    );
    const at = badgeAt(annotation);
    if (at && n !== undefined) {
      badges.push(
        <g key={i} className="manual-guide-ann manual-guide-badge" {...hoverProps(n)} {...stateProps(n)}>
          <circle cx={at[0]} cy={at[1]} r={BADGE_RADIUS * k} />
          <text x={at[0]} y={at[1]} fontSize={BADGE_FONT * k} textAnchor="middle" dominantBaseline="central">
            {n}
          </text>
        </g>,
      );
    }
  });

  return (
    <figure className="manual-guide" data-guide-id={guide.id}>
      <div
        ref={frameRef}
        className="manual-guide-frame"
        style={{ aspectRatio: `${guide.width} / ${guide.height}`, maxWidth: guide.width }}
      >
        <img
          src={guide.src}
          alt={guide.alt[lang]}
          width={guide.width}
          height={guide.height}
          loading="lazy"
          aria-describedby={guide.steps.length > 0 ? stepsId : undefined}
        />
        <svg
          className="manual-guide-overlay"
          viewBox={`0 0 ${guide.width} ${guide.height}`}
          aria-hidden="true"
          data-has-active={active !== null ? "" : undefined}
        >
          {highlights.length > 0 && (
            <>
              <defs>
                <mask id={maskId}>
                  <rect width={guide.width} height={guide.height} fill="white" />
                  {highlights.map((h, i) => (
                    <rect key={i} x={h.x} y={h.y} width={h.w} height={h.h} rx={6 * k} fill="black" />
                  ))}
                </mask>
              </defs>
              <rect
                className="manual-guide-dim"
                width={guide.width}
                height={guide.height}
                mask={`url(#${maskId})`}
              />
            </>
          )}
          {shapes}
          {badges}
        </svg>
      </div>
      {guide.steps.length > 0 && (
        <figcaption>
          <ol id={stepsId} className="manual-guide-steps">
            {guide.steps.map((step) => (
              <li
                key={step.n}
                tabIndex={0}
                data-n={step.n}
                data-active={step.n === active ? "" : undefined}
                onMouseEnter={() => setHovered(step.n)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setFocused(step.n)}
                onBlur={() => setFocused(null)}
              >
                <span className="manual-guide-step-number">{step.n}</span>
                <span>{step.text[lang]}</span>
              </li>
            ))}
          </ol>
        </figcaption>
      )}
    </figure>
  );
}
