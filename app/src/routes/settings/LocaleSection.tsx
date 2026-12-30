import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { CountryCodeInput } from "@/components/CountryCodeInput";
import { TimeZoneCombobox } from "@/components/TimeZoneCombobox";
import { Button } from "@/components/ui/button";
import { localeTag } from "@/i18n";
import { backendGetSettings } from "@/ipc/backend";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import { describeRegionMismatch, type StoreRegion } from "@/lib/storeRegion";
import {
  applyRegionToSettings,
  applyStoreRegionDefault,
  loadStoreRegion,
  regionSettings,
} from "@/lib/storeRegionDefault";
import {
  findByTimeZoneIdOrDefault,
  formatOffset,
  getOffsetMinutes,
  getOptionsForCountry,
} from "@/lib/time";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { Field } from "./Field";
import { SETTINGS_CARD, SETTINGS_ROWS } from "./card";

/** The saved store assignment (read-only); the shared store's draft when there is no backend. */
async function readAssignedStore(): Promise<{ storeId: string; storeName: string; storeCountryCode: string }> {
  try {
    return await backendGetSettings();
  } catch {
    return useBackendSettingsStore.getState();
  }
}

function countryName(countryCode: string, language: string): string {
  try {
    return new Intl.DisplayNames([localeTag(language)], { type: "region" }).of(countryCode) ?? countryCode;
  } catch {
    return countryCode;
  }
}

/** "대한민국 · UTC+09:00" — either half may be missing. */
function regionLabel(countryCode: string | null, offsetMinutes: number | null, language: string): string {
  return [countryCode && countryName(countryCode, language), offsetMinutes !== null && formatOffset(offsetMinutes)]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Country/time-zone picker (`SettingsPage.xaml:213-241`) — extracted from the former
 * Communication section onto the App tab (§A2). `onTimeZoneChange` reports the current zone up
 * to the caller: the App tab forwards it to `TimeSyncCard`, now a sibling instead of a child.
 *
 * With a store assigned, the store's region (`storeRegionDefault.ts`) is applied once as the default,
 * named under the fields, and a non-blocking warning appears while the settings differ from it.
 * A store whose bare offset is ambiguous applies nothing and asks the user to pick the zone.
 */
export function LocaleSection({
  onTimeZoneChange,
}: {
  onTimeZoneChange?: (timeZoneId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [pingCountryCode, setPingCountryCode] = useState("KR");
  const [pingTimeZoneId, setPingTimeZoneId] = useState("Asia/Seoul");
  // The last committed country (the box's text changes on every keystroke); the warning compares this.
  const [committedCountryCode, setCommittedCountryCode] = useState("KR");
  const [store, setStore] = useState<{ name: string; region: StoreRegion | null } | null>(null);
  // Set by any user edit, so a slow store lookup never overwrites a choice made meanwhile.
  const touchedRef = useRef(false);

  const show = (countryCode: string, timeZoneId: string) => {
    setPingCountryCode(countryCode);
    setCommittedCountryCode(countryCode);
    setPingTimeZoneId(timeZoneId);
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const settings = await getAppSettings();
        if (cancelled) {
          return;
        }
        if (!touchedRef.current) {
          show(settings.pingCountryCode, settings.pingTimeZoneId);
        }
      } catch {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      }

      const assigned = await readAssignedStore();
      if (cancelled || !assigned.storeId) {
        return;
      }
      const region = await loadStoreRegion(assigned.storeId, assigned.storeCountryCode);
      if (cancelled) {
        return;
      }
      setStore({ name: assigned.storeName || assigned.storeId, region });
      if (touchedRef.current) {
        return;
      }
      try {
        const applied = await applyStoreRegionDefault({
          storeId: assigned.storeId,
          fallbackCountry: assigned.storeCountryCode,
          region,
        });
        if (applied && !cancelled && !touchedRef.current) {
          show(applied.countryCode, applied.timeZoneId);
        }
      } catch {
        // No Tauri backend — the fields keep the saved values.
      }
    })();
    return () => {
      cancelled = true;
    };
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
   * `OnPingCountryCodeChanged` — committing a country code pulls the first time zone of that
   * country along with it (`GetOptionsForCountry(normalized).FirstOrDefault()`, which in C# runs
   * through `SelectedPingTimeZoneOption` and so saves both). A code the catalog has no zone for
   * saves the country code alone. `CountryCodeInput` only ever commits a code from the ISO
   * 3166-1 list: anything else stays in the box with its inline error and is never saved.
   */
  const handleCountryCodeCommit = (countryCode: string) => {
    touchedRef.current = true;
    setPingCountryCode(countryCode);
    setCommittedCountryCode(countryCode);

    const match = getOptionsForCountry(countryCode)[0];
    if (match === undefined) {
      persist({ pingCountryCode: countryCode });
      return;
    }

    setPingTimeZoneId(match.timeZoneId);
    useTimeSyncStore.setState({ timeZoneId: match.timeZoneId });
    persist({ pingCountryCode: countryCode, pingTimeZoneId: match.timeZoneId });
  };

  const handleTimeZoneChange = (timeZoneId: string) => {
    touchedRef.current = true;
    const option = findByTimeZoneIdOrDefault(timeZoneId);
    show(option.countryCode, option.timeZoneId);
    useTimeSyncStore.setState({ timeZoneId: option.timeZoneId });
    persist({ pingTimeZoneId: option.timeZoneId, pingCountryCode: option.countryCode });
  };

  const now = new Date();
  const region = store?.region ?? null;
  const storeSettings = region && regionSettings(region);
  const mismatch =
    region && describeRegionMismatch(region, { countryCode: committedCountryCode, timeZoneId: pingTimeZoneId }, now);
  const storeRegionLabel =
    region &&
    regionLabel(
      region.countryCode,
      region.offsetMinutes ?? (region.timeZoneId ? getOffsetMinutes(region.timeZoneId, now) : null),
      i18n.language,
    );

  const applyStoreRegion = () => {
    if (!storeSettings) {
      return;
    }
    touchedRef.current = true;
    show(storeSettings.countryCode, storeSettings.timeZoneId);
    useTimeSyncStore.setState({ timeZoneId: storeSettings.timeZoneId });
    void applyRegionToSettings(storeSettings).catch(() => {
      // No Tauri backend — the UI already shows the store's region.
    });
  };

  return (
    <section className={SETTINGS_CARD}>
      <h2 className="text-sm font-semibold">{t("Section_Locale.Text")}</h2>

      <div className={SETTINGS_ROWS}>
        <Field
          label={t("PingCountryCode_Header.Header")}
          description={t("PingCountryCode_Desc.Text")}
        >
          <CountryCodeInput
            aria-label={t("PingCountryCode_Header.Header")}
            value={pingCountryCode}
            onChange={setPingCountryCode}
            onCommit={handleCountryCodeCommit}
          />
        </Field>

        <Field label={t("PingTimeZone_Header.Header")}>
          <TimeZoneCombobox
            aria-label={t("PingTimeZone_Header.Header")}
            value={pingTimeZoneId}
            currentCountry={committedCountryCode}
            onChange={handleTimeZoneChange}
          />
        </Field>
      </div>

      {store && storeRegionLabel && (
        <p className="text-xs text-muted-foreground">
          {t("LocaleStore_Info", { store: store.name, region: storeRegionLabel })}
        </p>
      )}

      {store && region?.ambiguousZoneIds && region.offsetMinutes !== null && (
        <div
          role="status"
          className="space-y-2 rounded-md border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] p-3"
        >
          <p className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle size={16} aria-hidden="true" className="text-[var(--conn-caution-fg)]" />
            {t("LocaleStore_Ambiguous_Title")}
          </p>
          <p className="text-sm">
            {t("LocaleStore_Ambiguous_Body", { store: store.name, offset: formatOffset(region.offsetMinutes) })}
          </p>
        </div>
      )}

      {store && mismatch && (
        <div
          role="status"
          className="space-y-2 rounded-md border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] p-3"
        >
          <p className="flex items-center gap-2 text-sm font-semibold">
            <AlertTriangle size={16} aria-hidden="true" className="text-[var(--conn-caution-fg)]" />
            {t("LocaleStore_Mismatch_Title")}
          </p>
          <ul className="space-y-0.5 text-sm">
            <li>{t("LocaleStore_Mismatch_Store", { store: store.name, region: storeRegionLabel })}</li>
            <li>
              {t("LocaleStore_Mismatch_Current", {
                region: regionLabel(committedCountryCode, getOffsetMinutes(findByTimeZoneIdOrDefault(pingTimeZoneId).timeZoneId, now), i18n.language),
              })}
            </li>
          </ul>
          <p className="text-sm">{t("LocaleStore_Mismatch_Body")}</p>
          {storeSettings && (
            <Button size="sm" onClick={applyStoreRegion}>
              {t("LocaleStore_Mismatch_Apply")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
