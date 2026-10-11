import { useLocation } from "react-router-dom";
import { SCREEN_KEYS, type ScreenKey } from "./loader";

const DEVICE_TABS = ["overview", "power", "files", "inspect"] as const;

function isScreenKey(value: string): value is ScreenKey {
  return (SCREEN_KEYS as readonly string[]).includes(value);
}

/**
 * Maps a location to the screen key F1 / `?` should open (`docs/manual/CONTENT-GUIDE.md`'s
 * "Screen keys" table). `/devices/:id` reads its tab from `?tab=` with the same default/fallback
 * as `DeviceDetailPage` (missing or invalid → `overview`), so this always agrees with what the
 * page itself is showing. Anything unmapped — including `/manual*` — is `null`, which `F1` reads
 * as "open the manual home" instead of a specific topic.
 */
export function screenKeyForPath(pathname: string, search: string): ScreenKey | null {
  if (pathname === "/dashboard") {
    return "dashboard";
  }
  if (pathname === "/release-notes") {
    return "release-notes";
  }

  const setupMatch = /^\/setup\/([^/]+)$/.exec(pathname);
  if (setupMatch) {
    const key = `setup/${setupMatch[1]}`;
    return isScreenKey(key) ? key : null;
  }

  const diagnosticsMatch = /^\/diagnostics\/([^/]+)$/.exec(pathname);
  if (diagnosticsMatch) {
    const key = `diagnostics/${diagnosticsMatch[1]}`;
    return isScreenKey(key) ? key : null;
  }

  const deviceMatch = /^\/devices\/[^/]+$/.exec(pathname);
  if (deviceMatch) {
    const tabParam = new URLSearchParams(search).get("tab");
    const tab = (DEVICE_TABS as readonly string[]).includes(tabParam ?? "") ? tabParam : "overview";
    const key = `device/${tab}`;
    return isScreenKey(key) ? key : null;
  }

  return null;
}

export function useCurrentScreenKey(): ScreenKey | null {
  const { pathname, search } = useLocation();
  return screenKeyForPath(pathname, search);
}
