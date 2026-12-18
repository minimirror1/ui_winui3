import { useId } from "react";
import { useTranslation } from "react-i18next";
import { FilesRefreshButton, FilesTab } from "./FilesTab";

/**
 * 파일 관리 tab: the device file browser (tree + editor), always shown. Motion file transfer has
 * its own 모션 파일 tab (`MotionTab`).
 */
export function FileManagementTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 id={headingId} className="text-base font-semibold">
          {t("DeviceDetail_Tab_Files")}
        </h2>
        <FilesRefreshButton deviceId={deviceId} />
      </div>
      <FilesTab deviceId={deviceId} />
    </section>
  );
}
