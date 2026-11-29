import { Marked, Renderer } from "marked";
import type { Token, Tokens, TokenizerAndRendererExtension } from "marked";
import i18n, { type SupportedLanguage } from "@/i18n";
import { getGuide } from "./guides";
import { dedupeSlug, slugify } from "./slug";

export interface RenderedHeading {
  level: 2 | 3;
  text: string;
  id: string;
}

export interface RenderResult {
  html: string;
  headings: RenderedHeading[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function flattenInlineText(tokens: Token[]): string {
  return tokens
    .map((token) => {
      const generic = token as unknown as { tokens?: Token[]; text?: string };
      if (generic.tokens) {
        return flattenInlineText(generic.tokens);
      }
      return typeof generic.text === "string" ? generic.text : "";
    })
    .join("");
}

/**
 * Strips a heading's trailing `{#explicit-id}` from the raw markdown *before* marked tokenizes
 * it, so the inline lexer never sees (and renders) the `{#...}` literal. Explicit ids are
 * collected in document order, in parallel with `null` placeholders for headings that don't have
 * one, so the `heading` renderer below can consume them in the same order it is called.
 */
function stripExplicitHeadingIds(markdown: string): { markdown: string; explicitIds: (string | null)[] } {
  const explicitIds: (string | null)[] = [];
  const stripped = markdown.replace(/^(#{2,3})[ \t]+(.*)$/gm, (full, hashes: string, rest: string) => {
    const match = /^(.*?)[ \t]*\{#([^}]+)\}[ \t]*$/.exec(rest);
    if (match) {
      explicitIds.push(match[2].trim());
      return `${hashes} ${match[1].trim()}`;
    }
    explicitIds.push(null);
    return full;
  });
  return { markdown: stripped, explicitIds };
}

const LEADING_H1_RE = /^#(?!#)[ \t]+([^\n]*)\n?/;

/**
 * The reader (`ManualTopicPage`) and `HelpSheet` already render the frontmatter `title` as the
 * page/sheet heading, so a body that repeats it as `# Title` (every topic does, see
 * `docs/manual/CONTENT-GUIDE.md`) would show it twice — and unstyled the second time, since
 * `.manual-prose` has no `h1` rule. Dropping it here (rather than in all ~32 source files) keeps
 * the fix in one place. If the leading H1 doesn't match `title` it is demoted to `##` instead of
 * dropped, so real content is never silently discarded — it just loses the "is this a duplicate
 * title" ambiguity and renders/indexes like any other heading.
 */
function stripLeadingTitleHeading(markdown: string, title?: string): string {
  if (title === undefined) {
    return markdown;
  }
  const match = LEADING_H1_RE.exec(markdown);
  if (!match) {
    return markdown;
  }
  if (match[1].trim() !== title.trim()) {
    return `#${markdown}`;
  }
  return markdown.slice(match[0].length).replace(/^\n+/, "");
}

const CALLOUT_RE =
  /^ {0,3}>[ \t]?\[!(NOTE|TIP|WARNING|SINCE[ \t]+(\d+\.\d+\.\d+))\][ \t]*(?:\r?\n|$)((?: {0,3}>[ \t]?.*(?:\r?\n|$))*)/;

type CalloutType = "NOTE" | "TIP" | "WARNING" | "SINCE";

const CALLOUT_LABEL_KEYS: Record<Exclude<CalloutType, "SINCE">, string> = {
  NOTE: "Manual_CalloutNote",
  TIP: "Manual_CalloutTip",
  WARNING: "Manual_CalloutWarning",
};

/**
 * GitHub-style callout blocks (`> [!NOTE]` etc.) as a marked block extension — runs before the
 * default `blockquote` tokenizer, so a plain `>` quote (none in use yet) still falls through to
 * the default renderer untouched.
 */
const calloutExtension: TokenizerAndRendererExtension = {
  name: "callout",
  level: "block",
  tokenizer(src) {
    const match = CALLOUT_RE.exec(src);
    if (!match) {
      return undefined;
    }
    const [raw, marker, version, continuation] = match;
    const calloutType: CalloutType = marker.startsWith("SINCE") ? "SINCE" : (marker as CalloutType);
    const bodyMarkdown = continuation
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => line.replace(/^ {0,3}>[ \t]?/, ""))
      .join("\n")
      .replace(/\n$/, "");
    const tokens = this.lexer.blockTokens(bodyMarkdown, []);
    return { type: "callout", raw, calloutType, version, tokens };
  },
  renderer(token) {
    const t = i18n.getFixedT(currentLang);
    const calloutType = token.calloutType as CalloutType;
    const label =
      calloutType === "SINCE" ? t("Manual_SinceBadge", { version: token.version }) : t(CALLOUT_LABEL_KEYS[calloutType]);
    const body = this.parser.parse((token.tokens ?? []) as Token[]);
    return `<aside class="manual-callout manual-callout-${calloutType.toLowerCase()}" role="note"><p class="manual-callout-label">${escapeHtml(label)}</p>${body}</aside>`;
  },
  childTokens: ["tokens"],
};

// Per-`renderTopic` call state. marked's renderer callbacks take no caller context, so the
// current language and heading bookkeeping live here, reset at the top of every call — safe
// because rendering is synchronous and never re-entrant.
let currentLang: SupportedLanguage = "ko";
let explicitIdQueue: (string | null)[] = [];
let headingPointer = 0;
let usedSlugCounts = new Map<string, number>();
let collectedHeadings: RenderedHeading[] = [];

const marked = new Marked({
  gfm: true,
  extensions: [calloutExtension],
  // emStrongMask hook is added via .use() below — the constructor's `hooks` field requires
  // a Hooks instance, while use() accepts a plain HooksObject.
  renderer: {
    heading(token: Tokens.Heading) {
      const { tokens, depth } = token;
      if (depth !== 2 && depth !== 3) {
        return `<h${depth}>${this.parser.parseInline(tokens)}</h${depth}>`;
      }
      const explicit = explicitIdQueue[headingPointer] ?? null;
      headingPointer += 1;
      const plainText = flattenInlineText(tokens);
      const id = dedupeSlug(explicit ?? slugify(plainText), usedSlugCounts);
      collectedHeadings.push({ level: depth, text: plainText, id });
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>`;
    },
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }: Tokens.Link) {
      const manualMatch = /^manual:([a-z0-9-]+)(?:#([^\s]+))?$/.exec(href);
      const inner = this.parser.parseInline(tokens);
      if (manualMatch) {
        const [, id, anchor] = manualMatch;
        const anchorAttr = anchor ? ` data-manual-anchor="${escapeHtml(anchor)}"` : "";
        return `<a href="#" data-manual-link="${escapeHtml(id)}"${anchorAttr} class="manual-link">${inner}</a>`;
      }
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      return `<a href="${escapeHtml(href)}"${titleAttr}>${inner}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
      const altAttr = ` alt="${escapeHtml(text)}"`;
      // Korean is the source of truth (docs/manual/CONTENT-GUIDE.md) — a missing `en` image is
      // expected, not an error, so it swaps to the `ko` file on load failure instead of 404ing.
      if (currentLang === "en" && href.startsWith("/manual/en/")) {
        const fallback = href.replace("/manual/en/", "/manual/ko/");
        return `<img src="${escapeHtml(href)}"${altAttr}${titleAttr} loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(fallback)}';" />`;
      }
      return `<img src="${escapeHtml(href)}"${altAttr}${titleAttr} loading="lazy" />`;
    },
    // ```guide\nid: <guide-id>\n``` — an annotated screenshot. Only an empty slot is emitted here;
    // the page mounts `AnnotatedImage` into it (`ManualGuideSlots`). A missing or invalid guide
    // renders a note instead of failing the whole topic.
    code(token: Tokens.Code) {
      if (token.lang?.trim() !== "guide") {
        return Renderer.prototype.code.call(this, token);
      }
      const id = /^\s*id:\s*(\S+)\s*$/m.exec(token.text)?.[1] ?? "";
      const lookup = getGuide(id);
      if (lookup.guide) {
        return `<div class="manual-guide-slot" data-manual-guide="${escapeHtml(id)}"></div>`;
      }
      const detail = import.meta.env.DEV ? ` <code>${escapeHtml(lookup.error)}</code>` : "";
      return `<p class="manual-guide-missing" role="note">${escapeHtml(i18n.getFixedT(currentLang)("Manual_GuideMissing"))}${detail}</p>`;
    },
    table(token: Tokens.Table) {
      const html = Renderer.prototype.table.call(this, token);
      return `<div class="manual-table-scroll">${html}</div>`;
    },
  },
});

// CommonMark flanking-rule gap: a closing ** preceded by a Unicode punctuation or symbol
// character ([\p{P}\p{S}]) and followed directly by a Hangul/CJK syllable is not
// right-flanking, so marked's emStrongRDelimAst regex never closes the bold run.
//
// emStrongMask is called by marked once per inline context on the "masked source" string (n)
// used only for right-delimiter scanning — the actual token text is always extracted from the
// original source (e), so the rendered text is not affected by changes to n.
//
// Fix: when ** is preceded by a punct/symbol char AND followed by a Hangul/CJK syllable,
// replace that syllable with '.' in n so the scanner sees  punct**.  and matches via
// right-delimiter alternative 5 (punct ** punct).  Opening ** before Hangul text is NOT
// preceded by punct/symbol in normal prose, so they are unaffected.
marked.use({
  hooks: {
    emStrongMask(src: string): string {
      return src.replace(
        /([\p{P}\p{S}])(\*\*)([가-힯ㄱ-㆏ᄀ-ᇿ一-鿿])/gu,
        "$1$2.",
      );
    },
  },
});

export function renderTopic(markdown: string, lang: SupportedLanguage, title?: string): RenderResult {
  const { markdown: stripped, explicitIds } = stripExplicitHeadingIds(stripLeadingTitleHeading(markdown, title));
  currentLang = lang;
  explicitIdQueue = explicitIds;
  headingPointer = 0;
  usedSlugCounts = new Map();
  collectedHeadings = [];

  const html = marked.parse(stripped, { async: false }) as string;
  return { html, headings: collectedHeadings };
}
