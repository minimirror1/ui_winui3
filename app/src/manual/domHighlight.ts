import { highlightFragments } from "./highlight";

export const SEARCH_MARK_CLASS = "manual-search-mark";

/**
 * Wraps every occurrence of the folded `terms` in `root`'s text nodes in
 * `<mark class="manual-search-mark">`. Marks are built with `createElement` + text nodes only, so
 * no text is ever parsed as HTML. Returns a function that unwraps them again. Guide figures
 * (`[data-manual-guide]`) are skipped: React owns their DOM.
 */
export function highlightInElement(root: HTMLElement, terms: string[]): () => void {
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (node) =>
    node.parentElement?.closest("[data-manual-guide]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    textNodes.push(node as Text);
  }

  const marks: HTMLElement[] = [];
  for (const node of textNodes) {
    const fragments = highlightFragments(node.data, terms);
    if (!fragments.some((fragment) => fragment.match)) {
      continue;
    }
    const replacement = document.createDocumentFragment();
    for (const fragment of fragments) {
      if (fragment.match) {
        const mark = document.createElement("mark");
        mark.className = SEARCH_MARK_CLASS;
        mark.textContent = fragment.text;
        marks.push(mark);
        replacement.appendChild(mark);
      } else {
        replacement.appendChild(document.createTextNode(fragment.text));
      }
    }
    node.replaceWith(replacement);
  }

  return () => {
    const parents = new Set<Node>();
    for (const mark of marks) {
      if (mark.parentNode) {
        parents.add(mark.parentNode);
        mark.replaceWith(document.createTextNode(mark.textContent ?? ""));
      }
    }
    parents.forEach((parent) => parent.normalize());
  };
}
