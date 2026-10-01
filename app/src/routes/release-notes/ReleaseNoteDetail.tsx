import { useTranslation } from "react-i18next";
import type { ReleaseNote } from "@/data/release-notes";
import { RELEASE_NOTE_ICONS } from "./icons";

interface ReleaseNoteDetailProps {
  release: ReleaseNote;
  isInstalled: boolean;
}

/** Port of the detail `ScrollViewer` in `ReleaseNotesWindow.xaml`. */
export function ReleaseNoteDetail({ release, isInstalled }: ReleaseNoteDetailProps) {
  const { t } = useTranslation();

  return (
    <div className="max-w-[680px] space-y-0 overflow-y-auto p-8">
      <div className="flex items-center gap-3">
        <h2 className="text-4xl font-light">{release.displayVersion}</h2>
        {isInstalled ? (
          <span className="mt-2 rounded-full bg-[hsl(var(--primary))] px-3 py-0.5 text-xs text-[hsl(var(--primary-foreground))]">
            {t("ReleaseNotes_InstalledBadge")}
          </span>
        ) : null}
      </div>

      <p className="mt-0.5 text-sm text-[hsl(var(--muted-foreground))]">{release.date}</p>

      <h3 className="mt-7 text-xl font-semibold leading-snug">{release.headline}</h3>

      <hr className="my-5 border-[hsl(var(--border))]" />

      <ul className="space-y-6">
        {release.items.map((item, index) => {
          const Icon = RELEASE_NOTE_ICONS[item.icon];
          return (
            <li key={index} className="flex items-start gap-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]">
                <Icon size={19} />
              </span>
              <div className="space-y-1.5">
                <div className="text-base font-semibold">{item.title}</div>
                <p className="text-sm text-[hsl(var(--muted-foreground))]">{item.body}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
