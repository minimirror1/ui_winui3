import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { DEFAULT_CLOSE, DEFAULT_OPEN, effectivePcName, effectiveStoreName } from "../commitPlan";
import type { StepProps } from "../constants";
import { isRegisterOnly } from "../machine";
import { WizardFrame } from "../WizardFrame";

/** Screen 6c (§B.8): what was registered, what happens now, and where to go next. */
export function DoneStep({ state, onLater, verify }: StepProps & { verify: "ok" | "warn" | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const storeName = useBackendSettingsStore((s) => s.storeName);
  const pcName = useBackendSettingsStore((s) => s.pcName);
  const syncEnabled = useBackendSettingsStore((s) => s.isSyncEnabled);
  const interval = useBackendSettingsStore((s) => s.syncIntervalSeconds);
  const mapped = useBackendSettingsStore((s) => s.deviceObjectMappings.length);
  const newStore = state.store.choice?.kind === "new";

  if (isRegisterOnly(state)) {
    // Nothing local changed, so the names come from the wizard, and no next step needs an assignment.
    return (
      <WizardFrame
        mode={state.mode}
        step="done"
        title={t("RegWizard_Done_RegisteredTitle")}
        description={t("RegWizard_Done_RegisteredDesc", { store: effectiveStoreName(state), pc: effectivePcName(state) })}
        primary={{ label: t("RegWizard_Done_Close"), onClick: onLater }}
      >
        <section className="space-y-1">
          <h3 className="text-sm font-semibold">{t("RegWizard_Done_NowTitle")}</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>{t("RegWizard_Done_RegisteredHours", { open: DEFAULT_OPEN, close: DEFAULT_CLOSE })}</li>
            <li>{t("RegWizard_Done_RegisteredNotConnected")}</li>
          </ul>
        </section>
      </WizardFrame>
    );
  }

  return (
    <WizardFrame
      mode={state.mode}
      step="done"
      title={t("RegWizard_Done_Title")}
      description={t("RegWizard_Done_Desc", { store: storeName, pc: pcName })}
      primary={{ label: t("RegWizard_Done_Dashboard"), onClick: () => navigate("/dashboard") }}
      secondary={{ label: t("RegWizard_Done_Close"), onClick: onLater }}
    >
      <section className="space-y-1">
        <h3 className="text-sm font-semibold">{t("RegWizard_Done_NowTitle")}</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {newStore && (
            <>
              <li>{t("RegWizard_Done_NewStore", { store: storeName })}</li>
              <li>{t("RegWizard_Done_NewStoreHours", { open: DEFAULT_OPEN, close: DEFAULT_CLOSE })}</li>
            </>
          )}
          <li>{syncEnabled ? t("RegWizard_Done_SyncOn", { interval }) : t("RegWizard_Done_SyncOff")}</li>
          <li>{mapped > 0 ? t("RegWizard_Done_Mapped", { count: mapped }) : t("RegWizard_Done_MappedNone")}</li>
          {verify === "ok" && <li className="text-[var(--conn-success-fg)]">{t("RegWizard_Done_VerifyOk")}</li>}
          {verify === "warn" && (
            <li className="text-[var(--conn-caution-fg)]">
              {t("RegWizard_Done_VerifyWarn")} —{" "}
              <Link to="/diagnostics/status" className="underline">
                {t("RegWizard_Done_OpenDiagnostics")}
              </Link>
            </li>
          )}
        </ul>
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">{t("RegWizard_Done_NextTitle")}</h3>
        <div className="flex flex-wrap gap-3">
          <Link to="/setup/hours" className="rounded-md border border-[hsl(var(--border))] px-3 py-2 text-sm hover:bg-[hsl(var(--muted))]">
            {t("RegWizard_Done_NextHours")}
          </Link>
          <Link
            to="/setup/server/connect?step=devices"
            className="rounded-md border border-[hsl(var(--border))] px-3 py-2 text-sm hover:bg-[hsl(var(--muted))]"
          >
            {t("RegWizard_Done_NextDevices")}
          </Link>
        </div>
      </section>
    </WizardFrame>
  );
}
