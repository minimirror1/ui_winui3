import type { TFunction } from "i18next";

/** An expected duration in words. Rounded to 10 s from a minute up: it is an estimate. */
export function estimatedDurationText(durationMs: number, t: TFunction): string {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  if (seconds < 60) {
    return t("DeviceDetail_MotionReliability_seconds", { seconds });
  }
  if (seconds < 3600) {
    const rounded = Math.round(seconds / 10) * 10;
    return t("DeviceDetail_MotionReliability_minutes", {
      minutes: Math.floor(rounded / 60),
      seconds: rounded % 60,
    });
  }
  const minutes = Math.round(seconds / 60);
  return t("DeviceDetail_MotionReliability_hours", {
    hours: Math.floor(minutes / 60),
    minutes: minutes % 60,
  });
}

/** A whole percentage that never claims certainty: the two ends read ">99%" and "<1%". */
export function estimatedSuccessText(percent: number): string {
  if (percent > 99) {
    return ">99%";
  }
  if (percent < 1) {
    return "<1%";
  }
  return `${Math.round(percent)}%`;
}
