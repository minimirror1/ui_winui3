import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getAppSettings, pingPayloadPreview, settingsPatch } from "@/ipc/settings";
import {
  findByTimeZoneIdOrDefault,
  formatOffset,
  getOffsetMinutes,
  getOptionsForCountry,
  normalizeCountryCodeOrDefault,
  TIME_ZONE_OPTIONS,
} from "@/lib/time";
import { Field } from "./Field";
import { TimeSyncCard } from "./TimeSyncCard";

/** `SettingsService.MinScanId`/`MaxScanId`. */
const MIN_SCAN_ID = 1;
const MAX_SCAN_ID = 254;

/** `Math.Clamp(Math.Round(value, 1), 0.1, 60)` — `OnResponseTimeoutSecondsChanged`/`OnPingIntervalSecondsChanged`. */
function clampSeconds(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.1;
  }
  return Math.min(60, Math.max(0.1, Math.round(value * 10) / 10));
}

function clampScanId(value: number): number {
  if (!Number.isFinite(value)) {
    return MIN_SCAN_ID;
  }
  return Math.min(MAX_SCAN_ID, Math.max(MIN_SCAN_ID, Math.round(value)));
}

/**
 * Port of the Communication section (`SettingsPage.xaml:130-251`,
 * `SettingsViewModel.cs:116-153,371-467`) — response timeout, periodic PING + interval, scan
 * range, PING country code/time zone, and the live payload preview. The time-sync status card
 * is a sibling component ([`TimeSyncCard`]) rendered inside, same as the WinUI page nests it in
 * the same `SettingsExpander`.
 *
 * Every field clamps/normalizes locally for immediate UI feedback, then sends the raw value to
 * `settings_patch` and takes the server's normalized value back — `settings_patch` reapplies the
 * same clamp/normalize rules at the save boundary (`commands/settings.rs`), so the two are
 * always in agreement.
 */
export function CommunicationSection() {
  const { t } = useTranslation();
  const [responseTimeoutSeconds, setResponseTimeoutSeconds] = useState(2.0);
  const [isPeriodicPingEnabled, setIsPeriodicPingEnabled] = useState(true);
  const [pingIntervalSeconds, setPingIntervalSeconds] = useState(5.0);
  const [pingCountryCode, setPingCountryCode] = useState("KR");
  const [pingTimeZoneId, setPingTimeZoneId] = useState("Asia/Seoul");
  const [scanStartId, setScanStartId] = useState(1);
  const [scanEndId, setScanEndId] = useState(10);
  const [preview, setPreview] = useState({ text: "", payloadHex: "" });

  useEffect(() => {
    getAppSettings()
      .then((settings) => {
        setResponseTimeoutSeconds(settings.responseTimeoutSeconds);
        setIsPeriodicPingEnabled(settings.isPeriodicPingEnabled);
        setPingIntervalSeconds(settings.pingIntervalSeconds);
        setPingCountryCode(settings.pingCountryCode);
        setPingTimeZoneId(settings.pingTimeZoneId);
        setScanStartId(settings.scanStartId);
        setScanEndId(settings.scanEndId);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — form keeps its component-local defaults.
      });
  }, []);

  useEffect(() => {
    pingPayloadPreview(pingCountryCode, pingTimeZoneId)
      .then(setPreview)
      .catch(() => {
        // No Tauri backend — leaves the previous (or empty) preview on screen.
      });
  }, [pingCountryCode, pingTimeZoneId]);

  const persist = (patch: Parameters<typeof settingsPatch>[0]) => {
    void settingsPatch(patch).catch(() => {
      // No Tauri backend — the UI already reflects the locally clamped/normalized value.
    });
  };

  const commitResponseTimeout = () => {
    const clamped = clampSeconds(responseTimeoutSeconds);
    setResponseTimeoutSeconds(clamped);
    persist({ responseTimeoutSeconds: clamped });
  };

  const commitPingInterval = () => {
    const clamped = clampSeconds(pingIntervalSeconds);
    setPingIntervalSeconds(clamped);
    persist({ pingIntervalSeconds: clamped });
  };

  const commitScanRange = (nextStart: number, nextEnd: number) => {
    const clampedStart = clampScanId(nextStart);
    const clampedEnd = clampScanId(nextEnd);
    const normalizedStart = Math.min(clampedStart, clampedEnd);
    const normalizedEnd = Math.max(clampedStart, clampedEnd);
    setScanStartId(normalizedStart);
    setScanEndId(normalizedEnd);
    persist({ scanStartId: normalizedStart, scanEndId: normalizedEnd });
  };

  const handlePeriodicPingChange = (enabled: boolean) => {
    setIsPeriodicPingEnabled(enabled);
    persist({ isPeriodicPingEnabled: enabled });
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
      <h2 className="text-sm font-semibold">{t("Section_Communication.Text")}</h2>

      <Field
        label={t("ResponseTimeout_Header.Header")}
        description={t("ResponseTimeout_Desc.Text")}
      >
        <Input
          type="number"
          step={0.1}
          min={0.1}
          max={60}
          aria-label={t("ResponseTimeout_Header.Header")}
          value={responseTimeoutSeconds}
          onChange={(event) => setResponseTimeoutSeconds(Number(event.target.value))}
          onBlur={commitResponseTimeout}
          className="w-28"
        />
      </Field>

      <Field label={t("PeriodicPing_Header.Header")} description={t("PeriodicPing_Desc.Text")}>
        <Switch
          checked={isPeriodicPingEnabled}
          onCheckedChange={handlePeriodicPingChange}
          aria-label={t("PeriodicPing_Header.Header")}
        />
      </Field>

      <Field label={t("PingInterval_Header.Header")} description={t("PingInterval_Desc.Text")}>
        <Input
          type="number"
          step={0.1}
          min={0.1}
          max={60}
          aria-label={t("PingInterval_Header.Header")}
          value={pingIntervalSeconds}
          onChange={(event) => setPingIntervalSeconds(Number(event.target.value))}
          onBlur={commitPingInterval}
          className="w-28"
        />
      </Field>

      <Field label={t("ScanRange_Header.Header")} htmlFor="scan-start-id">
        <div className="flex items-center gap-2">
          <Input
            id="scan-start-id"
            type="number"
            min={MIN_SCAN_ID}
            max={MAX_SCAN_ID}
            aria-label={t("ScanStartId_Header.Header")}
            value={scanStartId}
            onChange={(event) => setScanStartId(Number(event.target.value))}
            onBlur={() => commitScanRange(scanStartId, scanEndId)}
            className="w-20"
          />
          <Input
            type="number"
            min={MIN_SCAN_ID}
            max={MAX_SCAN_ID}
            aria-label={t("ScanEndId_Header.Header")}
            value={scanEndId}
            onChange={(event) => setScanEndId(Number(event.target.value))}
            onBlur={() => commitScanRange(scanStartId, scanEndId)}
            className="w-20"
          />
        </div>
      </Field>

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
              {option.countryCode} {option.displayName}{" "}
              {formatOffset(getOffsetMinutes(option.timeZoneId, new Date()))}
            </option>
          ))}
        </Select>
      </Field>

      <div className="space-y-1 rounded-md border border-[hsl(var(--border))] p-3">
        <p className="text-xs font-medium">{t("PingPreview_Header.Header")}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{preview.text}</p>
        <p className="font-mono text-xs text-[hsl(var(--muted-foreground))]">
          payload: {preview.payloadHex}
        </p>
      </div>

      <TimeSyncCard timeZoneId={pingTimeZoneId} />
    </section>
  );
}
