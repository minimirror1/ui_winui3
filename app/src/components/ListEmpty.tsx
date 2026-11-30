import { Inbox } from "lucide-react";

/**
 * Empty list body (serial / packet / server traffic logs, saved devices): a muted icon over the line,
 * centred in its card — the quiet in-pane pattern, not the page-level `EmptyState` section — instead
 * of a lone left-aligned sentence in the corner.
 */
export function ListEmpty({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-24 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
      <Inbox aria-hidden="true" className="size-6" />
      <p className="text-xs">{label}</p>
    </div>
  );
}
