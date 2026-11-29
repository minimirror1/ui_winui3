import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import type { ReleaseNote } from "@/data/release-notes";

interface VersionListProps {
  releases: ReleaseNote[];
  selectedVersion: string;
  onSelect: (version: string) => void;
}

/** Port of the `ListView` in `ReleaseNotesWindow.xaml` — newest-first version list. */
export function VersionList({ releases, selectedVersion, onSelect }: VersionListProps) {
  const { t } = useTranslation();
  return (
    <ul
      aria-label={t("ReleaseNotes_VersionList")}
      className="w-[228px] shrink-0 space-y-1 overflow-y-auto border-r border-[hsl(var(--border))] bg-[hsl(var(--muted))]/40 p-2"
    >
      {releases.map((release) => {
        const isSelected = release.version === selectedVersion;
        return (
          <li key={release.version}>
            <button
              type="button"
              onClick={() => onSelect(release.version)}
              aria-current={isSelected}
              className={cn(
                "w-full rounded-md px-3 py-2 text-left text-sm transition-colors",
                isSelected
                  ? "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]"
                  : "hover:bg-[hsl(var(--muted))]",
              )}
            >
              <div className="font-semibold">{release.displayVersion}</div>
              <div
                className={cn(
                  "text-xs",
                  isSelected ? "opacity-90" : "text-[hsl(var(--muted-foreground))]",
                )}
              >
                {release.date}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
