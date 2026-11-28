/**
 * Applies the assigned store's region (`storeRegion.ts`) as the default PING country / time zone —
 * once per store id, so a later manual choice in the App tab is never overridden. Read-only on the
 * server side: the only server call is `backendGetStoreDetail`; the write goes to local app
 * settings (`settingsPatch`).
 */

import { backendGetStoreDetail } from "@/ipc/backend";
import { getAppSettings, settingsPatch } from "@/ipc/settings";
import { useTimeSyncStore } from "@/stores/timeSyncStore";
import { findByTimeZoneIdOrDefault } from "./time";
import { resolveStoreRegion, type StoreRegion } from "./storeRegion";

/** localStorage key holding the store id whose region was last applied as the default. */
export const STORE_REGION_MARKER_KEY = "acc.pingRegion.defaultAppliedFor";

function readMarker(): string | null {
  try {
    return localStorage.getItem(STORE_REGION_MARKER_KEY);
  } catch {
    return null;
  }
}

function writeMarker(storeId: string): void {
  try {
    localStorage.setItem(STORE_REGION_MARKER_KEY, storeId);
  } catch {
    // No storage (private mode / tests) — the default is simply offered again next time.
  }
}

/**
 * The store's region from its server detail; if that can't be read (no key, offline, error), the
 * locally saved `fallbackCountry` alone (country-only region, or null).
 */
export async function loadStoreRegion(storeId: string, fallbackCountry: string): Promise<StoreRegion | null> {
  const now = new Date();
  try {
    const detail = await backendGetStoreDetail(storeId);
    return resolveStoreRegion({ countryCode: detail.countryCode, timezone: detail.timezone }, now);
  } catch {
    return resolveStoreRegion({ countryCode: fallbackCountry }, now);
  }
}

export interface AppliedRegion {
  countryCode: string;
  timeZoneId: string;
}

/** The PING settings a region maps to (its country, else the zone's), or null without a catalog zone. */
export function regionSettings(region: StoreRegion): AppliedRegion | null {
  if (!region.timeZoneId) {
    return null;
  }
  const option = findByTimeZoneIdOrDefault(region.timeZoneId);
  return { countryCode: region.countryCode ?? option.countryCode, timeZoneId: option.timeZoneId };
}

/** Writes country + zone to app settings (only when they differ) and to `useTimeSyncStore`. */
export async function applyRegionToSettings({ countryCode, timeZoneId }: AppliedRegion): Promise<void> {
  let current: { pingCountryCode: string; pingTimeZoneId: string } | null = null;
  try {
    current = await getAppSettings();
  } catch {
    // No backend — patch unconditionally below.
  }
  if (current?.pingCountryCode !== countryCode || current.pingTimeZoneId !== timeZoneId) {
    await settingsPatch({ pingCountryCode: countryCode, pingTimeZoneId: timeZoneId });
  }
  useTimeSyncStore.setState({ timeZoneId });
}

/**
 * Applies the store's region once per `storeId`. Returns the applied values, or null when
 * nothing was applied (already applied for this store, region unknown, or zone outside the
 * catalog). The marker is set only after a successful apply, so a store whose info couldn't be
 * resolved is tried again next time. `region` may be passed when the caller already loaded it.
 */
export async function applyStoreRegionDefault({
  storeId,
  fallbackCountry,
  region,
}: {
  storeId: string;
  fallbackCountry: string;
  region?: StoreRegion | null;
}): Promise<AppliedRegion | null> {
  if (!storeId || readMarker() === storeId) {
    return null;
  }
  const resolved = region !== undefined ? region : await loadStoreRegion(storeId, fallbackCountry);
  const applied = resolved ? regionSettings(resolved) : null;
  if (!applied) {
    return null;
  }
  await applyRegionToSettings(applied);
  writeMarker(storeId);
  return applied;
}
