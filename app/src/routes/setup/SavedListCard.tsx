import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { savedDevicesOpenFile } from "@/ipc/savedDevices";
import { formatIsoDateTime } from "@/lib/format";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { SavedDevicesEditor } from "@/routes/dashboard/SavedDevicesEditor";
import { SETTINGS_CARD } from "@/routes/settings/card";

/**
 * 저장 장치 목록 entry point on the Connection tab (§A2) — count + saved-at, and the editor the
 * dashboard's ⋯ menu also opens. The dashboard loads the store on mount (`DashboardPage.tsx`);
 * this card does the same so the count is correct even when the Connection tab opens first.
 */
export function SavedListCard() {
  const { t, i18n } = useTranslation();
  const list = useSavedDevicesStore((state) => state.list);
  const loaded = useSavedDevicesStore((state) => state.loaded);
  const [editorOpen, setEditorOpen] = useState(false);

  useEffect(() => {
    if (!loaded) {
      void useSavedDevicesStore.getState().load();
    }
  }, [loaded]);

  return (
    <section className={SETTINGS_CARD}>
      <h2 className="text-sm font-semibold">{t("Setup_SavedList_Header")}</h2>

      <p className="text-sm text-muted-foreground">
        {list
          ? `${t("Setup_SavedList_Count", { count: list.devices.length })} · ${t("SavedDevices_SavedAt", { savedAt: formatIsoDateTime(list.savedAt, i18n.language) })}`
          : t("Setup_SavedList_None")}
      </p>

      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setEditorOpen(true)}>
          {t("SavedDevices_Edit")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void savedDevicesOpenFile().catch(() => {
              // `ipc/invoke.ts` already toasted this — just keep the click handler from
              // becoming an unhandled rejection.
            })
          }
        >
          {t("SavedDevices_OpenFile")}
        </Button>
      </div>

      <SavedDevicesEditor open={editorOpen} onOpenChange={setEditorOpen} />
    </section>
  );
}
