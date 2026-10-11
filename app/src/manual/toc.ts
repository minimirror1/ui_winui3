import type { RenderedHeading } from "./render";

export interface TocNode {
  id: string;
  text: string;
  level: 2 | 3;
  children: TocNode[];
}

/** Nests h3 headings under the preceding h2 — an h3 before any h2 stays at the top level. */
export function buildToc(headings: RenderedHeading[]): TocNode[] {
  const roots: TocNode[] = [];
  let currentH2: TocNode | null = null;

  for (const heading of headings) {
    const node: TocNode = { id: heading.id, text: heading.text, level: heading.level, children: [] };
    if (heading.level === 2) {
      roots.push(node);
      currentH2 = node;
    } else if (currentH2) {
      currentH2.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}
