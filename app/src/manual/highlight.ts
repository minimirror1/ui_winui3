/**
 * Text folding + highlight helpers shared by manual search (`search.ts`), the result list
 * (`ManualSearchBox`) and in-topic highlighting (`domHighlight.ts`). Everything returns plain
 * strings/fragments — callers render them as React text or DOM text nodes, never as HTML.
 */

/** NFC, accents stripped, lowercased. Hangul survives: its NFD jamo are letters, not marks, and NFC recomposes them. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase();
}

interface FoldedText {
  /** NFC form of the input — the string fragment offsets refer to. */
  source: string;
  folded: string;
  /** `map[i]` = index in `source` of folded char `i`; `map[folded.length]` = `source.length`. */
  map: number[];
}

function foldWithMap(text: string): FoldedText {
  const source = text.normalize("NFC");
  let folded = "";
  const map: number[] = [];
  for (let i = 0; i < source.length; ) {
    const char = String.fromCodePoint(source.codePointAt(i)!);
    const piece = char.charCodeAt(0) < 0x80 ? char.toLowerCase() : foldText(char);
    for (let k = 0; k < piece.length; k += 1) {
      map.push(i);
    }
    folded += piece;
    i += char.length;
  }
  map.push(source.length);
  return { source, folded, map };
}

/** Merged `[start, end)` ranges in `folded` where any of the (already folded) `terms` occur. */
function matchRanges(folded: string, terms: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const term of terms) {
    if (!term) {
      continue;
    }
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) {
      ranges.push([at, at + term.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push([...range]);
    }
  }
  return merged;
}

export interface HighlightFragment {
  text: string;
  match: boolean;
}

/**
 * Splits `text` into plain/matched runs for the folded `terms` (case/accent-insensitive). The
 * fragments are plain strings: rendering them as React children (or DOM text nodes) can never
 * inject markup, whatever `text` contains.
 */
export function highlightFragments(text: string, terms: string[]): HighlightFragment[] {
  const { source, folded, map } = foldWithMap(text);
  const fragments: HighlightFragment[] = [];
  let cursor = 0;
  for (const [start, end] of matchRanges(folded, terms)) {
    const from = map[start];
    const to = map[end];
    if (from > cursor) {
      fragments.push({ text: source.slice(cursor, from), match: false });
    }
    fragments.push({ text: source.slice(from, to), match: true });
    cursor = to;
  }
  if (cursor < source.length || fragments.length === 0) {
    fragments.push({ text: source.slice(cursor), match: false });
  }
  return fragments;
}

/**
 * A window of `text` around the first occurrence of any term, trimmed to whole words where it
 * can be, with `…` on a cut side. `null` when no term occurs.
 */
export function makeSnippet(text: string, terms: string[], maxLength = 110): string | null {
  const { source, folded, map } = foldWithMap(text);
  const first = matchRanges(folded, terms)[0];
  if (!first) {
    return null;
  }
  const matchStart = map[first[0]];
  let start = Math.max(0, matchStart - Math.floor(maxLength / 4));
  if (start > 0) {
    const space = source.indexOf(" ", start);
    if (space >= 0 && space < matchStart) {
      start = space + 1;
    }
  }
  let end = Math.min(source.length, start + maxLength);
  if (end < source.length) {
    const space = source.lastIndexOf(" ", end);
    if (space > map[first[1]]) {
      end = space;
    }
  }
  return `${start > 0 ? "…" : ""}${source.slice(start, end).trim()}${end < source.length ? "…" : ""}`;
}
