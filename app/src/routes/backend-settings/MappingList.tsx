import { useTranslation } from "react-i18next";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { buildMappingRows } from "./mapping";

/**
 * Port of the read-only "오브제 매핑" list (`BackendSettingsPage.xaml:295-352`). Editing is a
 * separate dialog, deferred past this phase (`docs/migration-status.md`) — this component only
 * ever displays [`buildMappingRows`]'s projection.
 */
export function MappingList() {
  const { t } = useTranslation();
  const serverObjects = useBackendSettingsStore((state) => state.serverObjects);
  const deviceObjectMappings = useBackendSettingsStore((state) => state.deviceObjectMappings);

  const rows = buildMappingRows(
    serverObjects,
    deviceObjectMappings,
    t("BackendSettings_NotInServerList"),
  );

  return (
    <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("BackendSettings_Mapping_Header.Text")}</h2>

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
