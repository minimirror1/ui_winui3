/**
 * Heading-anchor slug — lowercase, punctuation stripped, spaces to hyphens, Hangul kept
 * (`\p{L}` covers Hangul syllables same as Latin letters).
 */
export function slugify(text: string): string {
  return text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** First occurrence of a slug keeps `base`; repeats get `-2`, `-3`, … (GitHub's own scheme). */
export function dedupeSlug(base: string, used: Map<string, number>): string {
  const count = (used.get(base) ?? 0) + 1;
  used.set(base, count);
  return count === 1 ? base : `${base}-${count}`;
}
