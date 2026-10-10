import { useTranslation } from "react-i18next";
import type { DeviceDto } from "@/ipc/DeviceDto";

/** `FormatTime` — `hh:mm:ss`, shared with `MotionControlCard`'s timeline labels. */
function formatTime(ms: number): string {
  const totalSeconds = Math.max(Math.floor(ms / 1000), 0);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/** `MotionCreatedAtDisplay` — `"yyyy-MM-dd HH:mm:ss"`. */
function formatCreatedAt(iso: string): string {
  return iso.replace("T", " ").slice(0, 19);
}

/**
 * Port of the file-info card (`DeviceDetailPage.xaml:297-339`). Total Duration and Created At
 * read "Unavailable" until the Files tab's GET_FILES listing populates them (Phase 9e) — in the
 * legacy app these are reset to zero/default on every file load and only Data Points is ever a
 * real (possibly 0) number, so this is the correct state for this phase, not a placeholder.
 */
export function FileInfoCard({ device }: { device: DeviceDto | null }) {
  const { t } = useTranslation();
  const unavailable = t("DeviceDetail_Unavailable");

  const totalDuration =
    !device || device.motionTotalTimeMs === 0 ? unavailable : formatTime(device.motionTotalTimeMs);
  const dataPoints = String(device?.motionDataCount ?? 0);
  const createdAt =
    !device || !device.motionCreatedAt ? unavailable : formatCreatedAt(device.motionCreatedAt);

  return (
    <div className="space-y-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <h2 className="text-base font-semibold">{t("DeviceDetail_FileInfo")}</h2>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("DeviceDetail_TotalDuration")} value={totalDuration} />
        <Field label={t("DeviceDetail_DataPoints")} value={dataPoints} />
        <div className="col-span-2">
          <Field label={t("DeviceDetail_CreatedAt")} value={createdAt} />
        </div>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">{label}</p>
      <p className="text-sm">{value}</p>
    </div>
  );
}
