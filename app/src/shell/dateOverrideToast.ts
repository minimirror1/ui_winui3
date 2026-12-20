import type { DateOverrideSnapshot, DateOverrideToast } from "@/ipc/dateOverride";
import { deviceIdText } from "@/routes/operating-hours/devicePane/model";
import { dateRangeText, daysText, lineText, whenText } from "@/routes/operating-hours/dateOverride/text";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** How many retrying devices the toast names; the list behind "details" has them all. */
const NAMED_DEVICES = 2;

/** What the worker did, then how far the devices are. */
export function dateOverrideToastMessage(
  toast: DateOverrideToast,
  snapshot: Pick<DateOverrideSnapshot, "today" | "timeZoneId"> | null,
  t: Translate,
): string {
  if (toast.kind === "externalMtScWrite") return t("DateOverride_Toast_ExternalMtScWrite");
  if (toast.kind === "restoredFromServerCache") return t("DateOverride_Toast_RestoredFromServerCache");

  const zone = snapshot ?? { today: "", timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const parts = [
    headline(toast, t),
    t("DateOverride_Toast_Detail", {
      setOk: toast.setOk,
      readOk: toast.readOk,
      total: toast.total,
      failed: toast.failed,
    }),
    ...toast.devices
      .filter((device) => device.state === "retrying")
      .slice(0, NAMED_DEVICES)
      .map((device) =>
        t("DateOverride_Toast_Detail_Retrying", {
          device: deviceIdText(device.deviceId),
          time: whenText(device.nextAttemptAt, zone, t),
        }),
      ),
  ];
  return parts.join(" · ");
}

function headline({ kind, items, readOk }: DateOverrideToast, t: Translate): string {
  const key = kind === "startupRestore" ? "DateOverride_Toast_StartupRestore" : "DateOverride_Toast_StartupApply";
  const titles = [...new Map(items.map((item) => [item.overrideId, item.title || t("DateOverride_Untitled")])).values()];
  // No device confirmed: the sentence must not say it was done.
  const suffix = readOk === 0 ? "_Failed" : "";
  if (titles.length !== 1 || suffix) {
    return t(`${key}${suffix || "_Many"}`, { count: titles.length, titles: titles.join(", ") });
  }
  const dates = items.map((item) => item.date).sort();
  const values = [...new Set(items.map((item) => (item.value ? lineText(item.value, t) : "—")))];
  const value = values.length === 1 ? values[0] : t("DateOverride_Dialog_Preview_PerDevice");
  return t(key, {
    date: dateRangeText(dates[0], dates[dates.length - 1], t),
    title: titles[0],
    day: daysText([...new Set(items.map((item) => item.day))], t),
    baseline: value,
    value,
  });
}

/** Where "details" leads: the override in question, or the weekly schedule when that is what needs sending. */
export function dateOverrideToastTarget({ kind, items }: DateOverrideToast): string {
  if (kind === "restoredFromServerCache") return "/setup/hours?view=weekly";
  const id = items[0]?.overrideId;
  return `/setup/hours?view=overrides${id ? `&override=${encodeURIComponent(id)}` : ""}`;
}
