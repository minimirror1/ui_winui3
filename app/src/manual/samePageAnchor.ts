import type { MouseEvent as ReactMouseEvent } from "react";

/**
 * A bare `[text](#heading)` link renders as `<a href="#heading">`. Left to the browser it sets
 * `location.hash`, HashRouter reads that as the route `/heading`, no `<Route>` matches and the
 * whole window goes blank. The manual's body click handlers (`ManualTopicPage`, `HelpSheet`) call
 * this instead: it cancels that navigation and scrolls to the heading inside the body that was
 * clicked — not through `document`, where the help sheet's copy of a heading can sit behind the
 * manual page's own. Returns whether the click was on such a link.
 */
export function followSamePageAnchor(event: ReactMouseEvent<HTMLElement>): boolean {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
  if (!link) {
    return false;
  }
  event.preventDefault();
  const id = link.getAttribute("href")?.slice(1);
  Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[id]"))
    .find((element) => element.id === id)
    ?.scrollIntoView();
  return true;
}
