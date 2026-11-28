import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { buildMappingRows } from "./mapping";

/**
 * Port of the "오브제 매핑" list (`BackendSettingsPage.xaml:295-352`) plus the edit entry point —
 * this component stays read-only (displays [`buildMappingRows`]'s projection); editing happens in
 * the setup wizard's devices-only screen, opened from the button here (shown only once registered;
 * it is the page's only entry to that screen).
 */
export function MappingList() {
  const { t } = useTranslation();
  const serverObjects = useBackendSettingsStore((state) => state.serverObjects);
  const deviceObjectMappings = useBackendSettingsStore((state) => state.deviceObjectMappings);
  // Same "registered" rule as RegistrationStatusCard: nothing to fix before registration.
  const registered = useBackendSettingsStore((state) => Boolean(state.storeId && state.pcId));
  const navigate = useNavigate();

  const rows = buildMappingRows(
    serverObjects,
    deviceObjectMappings,
    t("BackendSettings_NotInServerList"),
  );

  return (
    <section className="space-y-3 rounded-lg border border-[hsl(var(--border))] p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{t("BackendSettings_Mapping_Header.Text")}</h2>
        {registered && (
          <Button type="button" variant="outline" onClick={() => navigate("/setup/server/connect?step=devices")}>
            {t("RegStatus_FixDevices")}
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          {t("BackendSettings_MappingEmpty")}
        </p>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[hsl(var(--muted-foreground))]">
              <th className="pb-1 font-medium">{t("BackendSettings_ServerObjectId_Header")}</th>
              <th className="pb-1 font-medium">{t("BackendSettings_LocalId_Header")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.objectId}>
                <td className="py-1">
                  <span className="block font-medium">{row.objectName ?? row.objectId}</span>
                  {row.objectName !== null && (
                    <span className="block text-[11px] text-[hsl(var(--muted-foreground))]">{row.objectId}</span>
                  )}
                </td>
                <td className="py-1 align-top">{row.localObjectIdText || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
