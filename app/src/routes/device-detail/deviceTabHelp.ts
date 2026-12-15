import type { ScreenKey } from "@/manual";
import type { HelpTarget } from "@/stores/helpStore";
import type { DetailTab } from "./DeviceDetailPage";

/**
 * What the device detail page's `?` and F1 open per tab. 파일 관리 and 모션 파일 share the
 * `device-files` topic (the manual is not split per tab), so each lands on its own section anchor.
 */
export const DEVICE_TAB_HELP: Record<DetailTab, { screenKey: ScreenKey; anchor?: string }> = {
  overview: { screenKey: "device/overview" },
  power: { screenKey: "device/power" },
  files: { screenKey: "device/files", anchor: "장치-파일-고급" },
  "motion-files": { screenKey: "device/files", anchor: "모션-파일" },
  inspect: { screenKey: "device/inspect" },
};

/**
 * F1's target on `/devices/:id` — same `?tab=` fallback as the page (missing/invalid → 재생);
 * `null` anywhere else. Needed because `screenKeyForPath` (src/manual) does not know 모션 파일.
 */
export function deviceTabHelpTarget(pathname: string, search: string): HelpTarget | null {
  if (!/^\/devices\/[^/]+$/.test(pathname)) return null;
  const tab = new URLSearchParams(search).get("tab") ?? "";
  return Object.hasOwn(DEVICE_TAB_HELP, tab) ? DEVICE_TAB_HELP[tab as DetailTab] : DEVICE_TAB_HELP.overview;
}
