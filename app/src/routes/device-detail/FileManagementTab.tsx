import { useTranslation } from "react-i18next";
import { Disclosure } from "@/components/ui/disclosure";
import { MotionTab } from "./MotionTab";
import { FilesTab } from "./FilesTab";

/**
 * 파일 관리 tab (A5): the C1 모션 파일 transfer sections on top, 장치 파일 (고급) folded below
 * — `MotionTab`/`FilesTab` themselves are unchanged, just regrouped under one tab instead of two.
 */
export function FileManagementTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();

  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("DeviceDetail_Tab_Motion")}</h2>
        <MotionTab deviceId={deviceId} />
      </section>

      <Disclosure summary={t("DeviceDetail_Tab_Files")}>
        <FilesTab deviceId={deviceId} />
      </Disclosure>
    </div>
  );
}
