import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { buildMappingRows } from "./mapping";
import { MappingDialog } from "./MappingDialog";

/**
 * Port of the "오브제 매핑" list (`BackendSettingsPage.xaml:295-352`) plus the edit entry point —
 * this component stays read-only (displays [`buildMappingRows`]'s projection); editing happens in
 * [`MappingDialog`], opened from the button here (`OnEditObjectMappingsClicked`).
 */
export function MappingList() {
  const { t } = useTranslation();
  const serverObjects = useBackendSettingsStore((state) => state.serverObjects);
  const deviceObjectMappings = useBackendSettingsStore((state) => state.deviceObjectMappings);
  const [dialogOpen, setDialogOpen] = useState(false);

  const rows = buildMappingRows(
    serverObjects,
    deviceObjectMappings,
    t("BackendSettings_NotInServerList"),
  );

  return (
    <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t("BackendSettings_Mapping_Header.Text")}</h2>
        <Button type="button" variant="outline" onClick={() => setDialogOpen(true)}>
          {t("BackendMapping_EditButton")}
        </Button>
      </div>

      <MappingDialog open={dialogOpen} onOpenChange={setDialogOpen} />

      {rows.length === 0 ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {t("BackendSettings_MappingEmpty")}
        </p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[hsl(var(--muted-foreground))]">
              <th className="pb-1 font-medium">{t("BackendSettings_ObjectName_Header")}</th>
              <th className="pb-1 font-medium">{t("BackendSettings_ServerObjectId_Header")}</th>
              <th className="pb-1 font-medium">{t("BackendSettings_LocalId_Header")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.objectId}>
                <td className="py-0.5">{row.objectName ?? row.objectId}</td>
                <td className="py-0.5">{row.objectId}</td>
                <td className="py-0.5">{row.localObjectIdText || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
