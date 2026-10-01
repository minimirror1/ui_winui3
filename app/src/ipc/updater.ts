import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

/**
 * `tauri-plugin-updater` / `tauri-plugin-process` wrappers. WinUI had no updater at all
 * (`GenerateAppInstallerFile=false`, `HoursBetweenUpdateChecks=0` — `docs/architecture.md` §8.1),
 * so this is new surface rather than a port. Kept in `src/ipc/*` with the `invoke` helpers so UI
 * code never reaches for a Tauri plugin module directly and tests can mock one path.
 *
 * Endpoint + minisign public key live in `tauri.conf.json` `plugins.updater`; both are still
 * placeholders — see `docs/release-process.md`.
 */

export type { Update };

/** Resolves to `null` when the endpoint reports no newer version. */
export function checkForUpdate(): Promise<Update | null> {
  return check();
}

/**
 * Downloads, verifies (minisign) and installs. On Windows the NSIS/MSI installer takes over and
 * exits the app, so the `relaunch()` below is what covers the other platforms — the ordering is
 * the plugin's own documented sequence.
 */
export async function installUpdate(update: Update): Promise<void> {
  await update.downloadAndInstall();
  await relaunch();
}

/** `AppInstance.Restart` replacement (§8.2 item 6). Not used for theme changes — §5.2 dropped that. */
export function relaunchApp(): Promise<void> {
  return relaunch();
}
