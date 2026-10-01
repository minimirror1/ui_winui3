import { useTranslation } from "react-i18next";
import { dateTimeText } from "@/lib/backendTraffic";
import type { BackendTrafficStatusDto } from "@/ipc/BackendTrafficStatusDto";

/**
 * Port of the status grid (`ServerMonitorPage.xaml:16-39`) — Server URL / Connection / Last success
 * / Last failure / Latest error. Online/Offline are rendered from `isServerOnline` through i18n
 * rather than a raw `"Online"`/`"Offline"` string off the wire, so the display text follows the
 * active language while the boolean stays the one source of truth.
 */
export function StatusPanel({ status }: { status: BackendTrafficStatusDto }) {
  const { t } = useTranslation();

  const rows: { label: string; value: string }[] = [
    { label: t("ServerMonitor_Status_ServerUrl"), value: status.serverUrl || "-" },
    {
      label: t("ServerMonitor_Status_Connection"),
      value: t(status.isServerOnline ? "ServerMonitor_Status_Online" : "ServerMonitor_Status_Offline"),
    },
    { label: t("ServerMonitor_Status_LastSuccess"), value: dateTimeText(status.lastSuccessAt) },
    { label: t("ServerMonitor_Status_LastFailure"), value: dateTimeText(status.lastFailureAt) },
    { label: t("ServerMonitor_Status_LatestError"), value: status.lastErrorMessage ?? "-" },
  ];

  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="font-semibold">{row.label}</dt>
          <dd className="break-words">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
