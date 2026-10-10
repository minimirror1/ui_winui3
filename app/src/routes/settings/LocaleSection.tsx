import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import {
  findByTimeZoneIdOrDefault,
  formatOffset,
  getOffsetMinutes,
  getOptionsForCountry,
  localizedCountryName,
  normalizeCountryCodeOrDefault,
  TIME_ZONE_OPTIONS,
} from "@/lib/time";
import { Field } from "./Field";

/**
 * Country/time-zone picker (`SettingsPage.xaml:213-241`) — extracted from the former
 * Communication section onto the App tab (§A2). `onTimeZoneChange` reports the current zone up
 * to the caller: the App tab forwards it to `TimeSyncCard`, now a sibling instead of a child.
 */
export function LocaleSection({
  onTimeZoneChange,
}: {
  onTimeZoneChange?: (timeZoneId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [pingCountryCode, setPingCountryCode] = useState("KR");
  const [pingTimeZoneId, setPingTimeZoneId] = useState("Asia/Seoul");

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setPingCountryCode(settings.pingCountryCode);
        setPingTimeZoneId(settings.pingTimeZoneId);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });
  }, []);

  useEffect(() => {
    onTimeZoneChange?.(pingTimeZoneId);
  }, [pingTimeZoneId, onTimeZoneChange]);

  const persist = (patch: Parameters<typeof settingsPatch>[0]) => {
    void settingsPatch(patch).catch(() => {
      // No Tauri backend — the UI already reflects the locally clamped/normalized value.
    });
  };

  /**
   * `OnPingCountryCodeChanged` — committing a country code normalizes it and pulls the first
   * time zone of that country along with it (`GetOptionsForCountry(normalized).FirstOrDefault()`,
   * which in C# runs through `SelectedPingTimeZoneOption` and so saves both). A code the catalog
   * has no zone for saves the country code alone.
   */
  const handleCountryCodeCommit = () => {
    const normalized = normalizeCountryCodeOrDefault(pingCountryCode);
    setPingCountryCode(normalized);

    const match = getOptionsForCountry(normalized)[0];
    if (match === undefined) {
      persist({ pingCountryCode: normalized });
      return;
    }

    setPingTimeZoneId(match.timeZoneId);
    persist({ pingCountryCode: normalized, pingTimeZoneId: match.timeZoneId });
  };

  const handleTimeZoneChange = (timeZoneId: string) => {
    const option = findByTimeZoneIdOrDefault(timeZoneId);
    setPingTimeZoneId(option.timeZoneId);
    setPingCountryCode(option.countryCode);
    persist({ pingTimeZoneId: option.timeZoneId, pingCountryCode: option.countryCode });
  };

  return (
    <section className="space-y-4 rounded-lg border border-[hsl(var(--border))] p-4">
      <h2 className="text-sm font-semibold">{t("Section_Locale.Text")}</h2>

      <Field
        label={t("PingCountryCode_Header.Header")}
        description={t("PingCountryCode_Desc.Text")}
      >
        <Input
          type="text"
          maxLength={2}
          aria-label={t("PingCountryCode_Header.Header")}
          value={pingCountryCode}
          onChange={(event) => setPingCountryCode(event.target.value.toUpperCase())}
          onBlur={handleCountryCodeCommit}
          className="w-20"
        />
      </Field>

      <Field label={t("PingTimeZone_Header.Header")}>
        <Select
          aria-label={t("PingTimeZone_Header.Header")}
          value={pingTimeZoneId}
          onChange={(event) => handleTimeZoneChange(event.target.value)}
        >
          {TIME_ZONE_OPTIONS.map((option) => (
            <option key={option.timeZoneId} value={option.timeZoneId}>
              {option.countryCode} {localizedCountryName(option, i18n.language)}{" "}
              {formatOffset(getOffsetMinutes(option.timeZoneId, new Date()))}
            </option>
          ))}
        </Select>
      </Field>
    </section>
  );
}
