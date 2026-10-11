import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { HelpButton } from "@/components/HelpButton";
import { getAppVersion } from "@/ipc/app";
import {
  findReleaseNote,
  findReleaseNoteForAppVersion,
  latestReleaseNote,
  releaseNotes,
  versionsMatch,
} from "@/data/release-notes";
import { UpdateCheckButton } from "./UpdateCheckButton";
import { VersionList } from "./VersionList";
import { ReleaseNoteDetail } from "./ReleaseNoteDetail";

/**
 * Port of `ReleaseNotesWindow.xaml` / `ReleaseNotesViewModel.cs` as a route (R9: single-window —
 * no second webview). Default selection mirrors the view model's constructor: the release note
 * for the running app version, falling back to the latest note.
 */
export function ReleaseNotesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);

  useEffect(() => {
    getAppVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion(null));
  }, []);

  const selected = selectedVersion
    ? (findReleaseNote(selectedVersion) ?? latestReleaseNote)
    : (findReleaseNoteForAppVersion(appVersion) ?? latestReleaseNote);

  const isInstalled = appVersion !== null && versionsMatch(appVersion, selected.version);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-4">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{t("ReleaseNotes_Title")}</span>
          <HelpButton screenKey="release-notes" />
        </div>
        <div className="flex items-center gap-2">
          <UpdateCheckButton />
          <button
            type="button"
            aria-label={t("ReleaseNotes_Close")}
            onClick={() => navigate(-1)}
            className="rounded p-1 hover:bg-[hsl(var(--muted))]"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <VersionList
          releases={releaseNotes}
          selectedVersion={selected.version}
          onSelect={setSelectedVersion}
        />
        <ReleaseNoteDetail release={selected} isInstalled={isInstalled} />
      </div>
    </div>
  );
}
