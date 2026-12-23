import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { formatIsoDateTime, timeSpanToShortString } from "@/lib/format";

/**
 * Port of the file-info card (`DeviceDetailPage.xaml:297-339`). Data Points comes from the
 * GET_FILES listing and reads "Unavailable" until one has answered; Total Duration and Created At are whatever the device status reported, and
 * read "Unavailable" while that is zero/absent. The duration uses the same mm:ss form as the
 * dashboard card and the motion control card. `action` (the page's 파일 바꾸기) sits in the card's
 * header row rather than floating under it.
 */
export function FileInfoCard({ device, action }: { device: DeviceDto | null; action?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const unavailable = t("DeviceDetail_Unavailable");

  const totalDuration =
    !device || device.motionTotalTimeMs === 0 ? unavailable : timeSpanToShortString(device.motionTotalTimeMs);
  const dataPoints = device?.motionDataCount == null ? unavailable : String(device.motionDataCount);
  const createdAt =
    !device || !device.motionCreatedAt ? unavailable : formatIsoDateTime(device.motionCreatedAt, i18n.language);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-surface">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("DeviceDetail_FileInfo")}</h2>
        {action}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-x-6 gap-y-3">
        <Field label={t("DeviceDetail_TotalDuration")} value={totalDuration} />
        <Field label={t("DeviceDetail_DataPoints")} value={dataPoints} />
        <Field label={t("DeviceDetail_CreatedAt")} value={createdAt} />
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium tabular-nums">{value}</p>
    </div>
  );
}
