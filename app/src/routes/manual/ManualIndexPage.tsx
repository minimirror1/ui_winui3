import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { buildKeywordEntries, groupKeywords, OTHER_GROUP_LABEL } from "@/manual/keywordIndex";
import { useManualLang } from "@/manual/useManualLang";
import { ManualShell } from "./ManualShell";

/** 색인 — every topic's keywords, 가나다/alphabetically sorted and bucketed by initial letter. */
export default function ManualIndexPage() {
  const { t } = useTranslation();
  const lang = useManualLang();
  const groups = groupKeywords(buildKeywordEntries(lang), lang);

  return (
    <ManualShell lang={lang} currentTopicId={null}>
      <h1 className="text-lg font-semibold">{t("Manual_IndexLink")}</h1>
      <div className="mt-4 space-y-4">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="text-sm font-semibold text-[hsl(var(--muted-foreground))]">
              {group.label === OTHER_GROUP_LABEL ? t("Manual_KeywordOtherGroup") : group.label}
            </div>
            <ul className="mt-1 space-y-1">
              {group.entries.map((entry, entryIndex) => (
                <li key={`${entry.topicId}-${entry.keyword}-${entryIndex}`} className="text-sm">
                  <Link
                    to={`/manual/${entry.topicId}${entry.anchor ? `?h=${entry.anchor}` : ""}`}
                    className="text-[hsl(var(--primary))] hover:underline"
                  >
                    {entry.keyword}
                  </Link>
                  <span className="ml-2 text-[hsl(var(--muted-foreground))]">— {entry.topicTitle}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </ManualShell>
  );
}
