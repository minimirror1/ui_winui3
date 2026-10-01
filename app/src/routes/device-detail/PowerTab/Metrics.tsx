import { useTranslation } from "react-i18next";

/** The four cells of `DeviceDetailPage.xaml:577-627`, in the order the XAML lays them out. */
const METRIC_LABEL_KEYS = [
  "DeviceDetail_MetricVoltage",
  "DeviceDetail_MetricCurrent",
  "DeviceDetail_MetricPower",
  "DeviceDetail_MetricCycles",
] as const;

/** `Text="—"` — the placeholder every cell shows in the current app. */
const PLACEHOLDER = "—";

/**
 * Port of the Power tab's 4-cell metrics grid (`DeviceDetailPage.xaml:577-627`).
 *
 * **The values are hard-coded `—` in the current app, and stay that way here.** No command in
 * the binary protocol reports voltage/current/power/cycle counts (`acc_protocol::BinaryCommand`
 * has nothing to ask), so there is nothing to bind: inventing numbers — or wiring a sensor that
 * does not exist — would be a new feature, and this phase ports behaviour. See the "계측 4칸"
 * row in `docs/migration-status.md`.
 */
export function Metrics() {
  const { t } = useTranslation();

  return (
    <div className="grid grid-cols-4 gap-2">
      {METRIC_LABEL_KEYS.map((key) => (
        <div key={key} className="rounded-md bg-[hsl(var(--muted))] px-2 py-2.5">
          <p className="mb-1 text-[10px] font-medium text-[hsl(var(--muted-foreground))]">
            {t(key)}
          </p>
          <p className="text-base font-semibold">{PLACEHOLDER}</p>
        </div>
      ))}
    </div>
  );
}
