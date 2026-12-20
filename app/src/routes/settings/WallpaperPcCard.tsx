import { Fragment, useEffect, useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import { CircleCheck, CircleX, Folder, Image as ImageIcon, Monitor, Undo2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { InlineAlert } from "@/components/InlineAlert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { hasTauriBackend } from "@/ipc/app";
import { openWallpaperFolder } from "@/ipc/wallpaper";
import type { WallpaperFitModeDto } from "@/ipc/WallpaperFitModeDto";
import type { WallpaperStatusDto } from "@/ipc/WallpaperStatusDto";
import { cn } from "@/lib/cn";
import { wallpaperName } from "@/lib/collageLayout";
import { completedAtText } from "@/lib/format";
import { useWallpaperStore } from "@/stores/wallpaperStore";
import { Field } from "./Field";
import { WallpaperPreview } from "./WallpaperPreview";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";

const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "bmp", "webp"];

const FIT_LABELS: Record<WallpaperFitModeDto, string> = {
  fill: "Wallpaper_Fit_Fill",
  fit: "Wallpaper_Fit_Fit",
  stretch: "Wallpaper_Fit_Stretch",
  center: "Wallpaper_Fit_Center",
  tile: "Wallpaper_Fit_Tile",
  span: "Wallpaper_Fit_Span",
};

/** `2026-12-19`, in this PC's time zone. */
function dayText(date: Date): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

const PILL = "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold";

function StatusPill({ appliedAt, failed }: { appliedAt: string | undefined; failed: boolean }) {
  const { t, i18n } = useTranslation();
  let content = null;
  if (failed) {
    content = (
      <span className={cn(PILL, "bg-[var(--relay-power-off-bg)] text-[var(--relay-power-off-fg)]")}>
        <CircleX size={12} aria-hidden="true" />
        {t("Wallpaper_Status_Failed")}
      </span>
    );
  } else if (appliedAt) {
    const date = new Date(appliedAt);
    const time = completedAtText(date, i18n.language);
    content = (
      <span className={cn(PILL, "bg-[var(--conn-success-bg)] text-[var(--conn-success-fg)]")}>
        <CircleCheck size={12} aria-hidden="true" />
        {dayText(date) === dayText(new Date())
          ? t("Wallpaper_Pc_AppliedAt", { time })
          : t("Wallpaper_Pc_AppliedOn", { date: `${dayText(date)} ${time}` })}
      </span>
    );
  }
  return (
    <span role="status" className="shrink-0">
      {content}
    </span>
  );
}

function Caption({ status }: { status: WallpaperStatusDto }) {
  const { t } = useTranslation();
  const b = <b className="font-semibold text-foreground" />;
  const { monitor, current, fitMode } = status;
  return (
    <p className="text-xs leading-5 text-muted-foreground wrap-anywhere">
      <Trans i18nKey="Wallpaper_Pc_Monitor" values={{ w: monitor.width, h: monitor.height }} components={{ b }} />
      {" · "}
      <Trans i18nKey="Wallpaper_Pc_FitLine" values={{ fit: t(FIT_LABELS[fitMode]) }} components={{ b }} />
      {current && (
        <>
          {" · "}
          <Trans i18nKey="Wallpaper_Current_Line" values={{ name: wallpaperName(current, t) }} components={{ b }} />
        </>
      )}
      {/* Span stretches one picture across the monitors instead. */}
      {current && fitMode !== "span" && ` · ${t("Wallpaper_Pc_AllMonitors")}`}
    </p>
  );
}

/** A path that wraps only after its separators. */
function FolderPath({ path }: { path: string }) {
  return (
    <span className="font-mono wrap-anywhere">
      {path.split(/(?<=[\\/])/).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * This PC's wallpaper from one photo: preview, picker, fit, restore, storage folder. In the browser preview the
 * picker is a file input and a photo is only shown, never applied.
 */
export function WallpaperPcCard() {
  const { t } = useTranslation();
  const { status, busy, error, load, applyFile, previewFile, setFit, restore, clearError } = useWallpaperStore();
  const fileInput = useRef<HTMLInputElement>(null);
  const backend = hasTauriBackend();

  useEffect(() => {
    void load();
  }, [load]);

  const changeable = status !== null && status.supported && !status.policyLocked;
  const canChange = changeable && busy === null;

  const pickPhoto = async () => {
    if (!backend) {
      fileInput.current?.click();
      return;
    }
    const path = await open({
      multiple: false,
      filters: [{ name: t("Wallpaper_Pick_Filter"), extensions: PHOTO_EXTENSIONS }],
    });
    if (path !== null) {
      await applyFile(path);
    }
  };

  return (
    <section aria-labelledby="wallpaper-pc-title" className={SETTINGS_CARD}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h2 id="wallpaper-pc-title" className="flex items-center gap-2 text-sm font-semibold">
          <Monitor size={16} aria-hidden="true" className="text-muted-foreground" />
          {t("Wallpaper_Pc_Title")}
        </h2>
        <StatusPill
          appliedAt={backend ? status?.current?.appliedAt : undefined}
          failed={error !== null && error.operation !== "load"}
        />
      </div>

      {status?.policyLocked && <InlineAlert error={{ message: t("Wallpaper_Error_PolicyLocked") }} />}
      {status && !status.supported && <InlineAlert error={{ message: t("Wallpaper_Error_Unsupported") }} />}
      {error && <InlineAlert error={{ message: t(error.messageKey), detail: error.detail }} onDismiss={clearError} />}

      <div className="space-y-1.5">
        <WallpaperPreview status={status} />
        {status && <Caption status={status} />}
        {!backend && (
          <>
            <p className="text-xs text-muted-foreground">{t("Wallpaper_Pc_BrowserNote")}</p>
            <input
              ref={fileInput}
              type="file"
              hidden
              aria-label={t("Wallpaper_Pick_Header")}
              accept={PHOTO_EXTENSIONS.map((extension) => `.${extension}`).join(",")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Cleared so picking the same file again still fires.
                event.target.value = "";
                if (file) void previewFile(file);
              }}
            />
          </>
        )}
      </div>

      <div className={SETTINGS_ROWS}>
        <Field label={t("Wallpaper_Pick_Header")} description={t("Wallpaper_Pick_Desc")}>
          <Button
            variant="outline"
            icon={<ImageIcon size={14} aria-hidden="true" />}
            aria-label={t("Wallpaper_Pick_Button")}
            disabled={!changeable || (busy !== null && busy !== "apply")}
            pending={busy === "apply"}
            onClick={() => void pickPhoto()}
          >
            {t("Wallpaper_Pick_Button")}
          </Button>
        </Field>

        <Field label={t("Wallpaper_Fit_Header")} description={t("Wallpaper_Fit_Desc")}>
          <Select
            className="w-33"
            value={status?.fitMode ?? "fill"}
            disabled={!canChange}
            onChange={(event) => void setFit(event.target.value as WallpaperFitModeDto)}
          >
            {Object.entries(FIT_LABELS).map(([fit, labelKey]) => (
              <option key={fit} value={fit}>
                {t(labelKey)}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          label={t("Wallpaper_Restore_Header")}
          description={
            status?.backupAt
              ? t("Wallpaper_Restore_Desc", { date: dayText(new Date(status.backupAt)) })
              : t("Wallpaper_Restore_None")
          }
        >
          <Button
            variant="outline"
            icon={<Undo2 size={14} aria-hidden="true" />}
            disabled={!changeable || !status.hasBackup || (busy !== null && busy !== "restore")}
            pending={busy === "restore"}
            onClick={() => void restore()}
          >
            {t("Wallpaper_Restore_Button")}
          </Button>
        </Field>

        <Field
          label={t("Wallpaper_Folder_Header")}
          description={status && <FolderPath path={status.storageDir} />}
        >
          <Button
            variant="outline"
            icon={<Folder size={14} aria-hidden="true" />}
            aria-label={t("Wallpaper_OpenFolder")}
            disabled={!backend}
            // The wrapper already showed the error toast.
            onClick={() => void openWallpaperFolder().catch(() => undefined)}
          >
            {t("Wallpaper_OpenFolder")}
          </Button>
        </Field>
      </div>
    </section>
  );
}
