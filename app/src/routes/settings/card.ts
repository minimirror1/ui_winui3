/**
 * Setup tab cards (t19-c9a): a raised --card surface on the canvas, the same border/shadow as the dashboard and
 * device-detail cards, a `text-sm font-semibold` `<h2>` header, and label/control rows split by dividers.
 */
export const SETTINGS_CARD = "space-y-4 rounded-lg border border-border bg-card p-4 shadow-surface";

/** Wraps a card's `Field` rows: a divider between rows, none above the first or under the last. */
export const SETTINGS_ROWS = "divide-y divide-border *:py-3 *:first:pt-0 *:last:pb-0";
