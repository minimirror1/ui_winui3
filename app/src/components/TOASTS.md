# Toasts: docked strip (t19-c18b)

**Decision.** `Toaster` is an in-flow strip at the bottom of the content column: `AppShell` puts it under
`<main>` (both in a flex column), the detached serial-monitor window under its page. While toasts show, the
strip takes height and `<main>` shrinks; when the queue is empty the strip is 0 high. Its row track grows with
`grid-template-rows` 0fr → 1fr, animated only under `motion-safe`. Nothing floats over page content, so no
control can be covered — by construction, not by tuning an offset.

**Why.** The t19-c17b overlap sweep (`task-logs/self-update/ux-audit-2026-12-01-c17b/overlap.md`) put a floating
stack at every candidate corner/lift over 14 pages × 4 configs; none was free of covered controls (card Stop at
zh 960, "Apply to selected days", server monitor "Copy selected", "지금 설치" at 1280). The pages differ too much
for any fixed position to be clear everywhere.

**Pinned bars.** The operating-hours write bar and the device-detail transport bar are `sticky bottom-0` inside
`<main>`, so they ride up with `<main>`'s bottom edge and stay visible directly above the strip; they move by the
strip height, never under it.

**Order.** Priority, then recency: errors, then warnings, then info/success; newest first within a rank. At
most 2 rows below xl (960×600: each row takes page height) and 3 from xl; the rest wait behind a "+N" line.
Plain info/success fold into "+N" once a newer toast arrives and drop after 2 s; errors, warnings, persistent
and action (Undo) toasts never fold.

**Dialogs.** Modals (`components/ui/dialog.tsx`, `fixed inset-0 z-50` portal with a scrim) render above the
strip. A toast raised while a modal is open stays visible behind the scrim and is announced (`role="alert"` /
`role="status"` live regions), but is not clickable until the dialog closes; it is NOT lifted above the scrim,
because a dialog panel may reach to 1 rem off the window bottom and a lifted toast would float over its footer —
the problem this change removes. Dialog outcomes that need an action are shown inside the dialog.

**Alternatives considered.**
- *Floating stack, tuned position* (t19-c15b top-right, t19-c16b/c17b bottom-right lifted): always covers some
  control on some page/size — rejected by the c17b sweep.
- *Docked in the sidebar* (under the Serial/Server indicators): 192 px wide, so error text with paths wraps into
  tall boxes; the bottom of the sidebar already holds the traffic and transfer indicators; not available in the
  serial-monitor window.
- *Title-bar chip with a popover*: no layout cost, but errors would not be readable without a click, and the
  title bar already carries the connection chips.
- *Strip above the page (under the title bar)*: pushes the page headers and tabs down on every toast — more
  motion in the reading area than a strip at the bottom, which only shortens the scroll viewport.
