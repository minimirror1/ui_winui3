import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import type { TocNode } from "@/manual/toc";

function TocButton({
  node,
  activeId,
  onSelect,
  indent,
}: {
  node: TocNode;
  activeId: string | null;
  onSelect: (id: string) => void;
  indent?: boolean;
}) {
  const isActive = node.id === activeId;
  return (
    <button
      type="button"
      onClick={() => onSelect(node.id)}
      aria-current={isActive ? "true" : undefined}
      className={cn(
        "block w-full truncate rounded px-2 py-1 text-left text-xs",
        indent && "pl-4",
        isActive ? "font-medium text-[hsl(var(--primary))]" : "text-[hsl(var(--muted-foreground))]",
      )}
    >
      {node.text}
    </button>
  );
}

/** Current topic's h2/h3 heading TOC — the active heading (scroll-tracked by the caller) is highlighted. */
export function ManualHeadingToc({
  nodes,
  activeId,
  onSelect,
}: {
  nodes: TocNode[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="px-2 text-xs font-semibold uppercase text-[hsl(var(--muted-foreground))]">
        {t("Manual_TocTitle")}
      </div>
      <ul className="space-y-0.5">
        {nodes.map((node) => (
          <li key={node.id}>
            <TocButton node={node} activeId={activeId} onSelect={onSelect} />
            {node.children.length > 0 && (
              <ul>
                {node.children.map((child) => (
                  <li key={child.id}>
                    <TocButton node={child} activeId={activeId} onSelect={onSelect} indent />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
