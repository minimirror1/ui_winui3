import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import { SECTION_LABEL_KEYS, type ManifestSection, type ManifestTopic } from "@/manual/manifest";

function TreeTopic({ topic, currentTopicId }: { topic: ManifestTopic; currentTopicId: string | null }) {
  const isCurrent = topic.id === currentTopicId;
  return (
    <li>
      <Link
        to={`/manual/${topic.id}`}
        aria-current={isCurrent ? "page" : undefined}
        className={cn(
          "block rounded px-2 py-1 text-sm",
          isCurrent
            ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
            : "hover:bg-[hsl(var(--muted))]",
        )}
      >
        {topic.title}
      </Link>
      {topic.children.length > 0 && (
        <ul className="ml-3 space-y-0.5 border-l border-[hsl(var(--border))] pl-2">
          {topic.children.map((child) => (
            <TreeTopic key={child.id} topic={child} currentTopicId={currentTopicId} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Hierarchical topic tree grouped by section (`manifest.ts`'s fixed `operate → setup → troubleshoot` order). */
export function ManualTree({
  manifest,
  currentTopicId,
}: {
  manifest: ManifestSection[];
  currentTopicId: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {manifest.map((section) => (
        <div key={section.section}>
          <div className="px-2 text-xs font-semibold uppercase text-[hsl(var(--muted-foreground))]">
            {t(SECTION_LABEL_KEYS[section.section])}
          </div>
          <ul className="space-y-0.5">
            {section.topics.map((topic) => (
              <TreeTopic key={topic.id} topic={topic} currentTopicId={currentTopicId} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
