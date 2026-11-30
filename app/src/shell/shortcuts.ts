/**
 * Every keyboard shortcut the app actually handles (grep `keydown`/`onKeyDown` before adding one) —
 * the one list both `HelpSheet`'s collapsed shortcut list and the `?` overlay (`ShortcutsOverlay`)
 * render, so the two can never disagree. Grouped by where the shortcut works; the array order is
 * the display order in both places.
 *
 * `keys` are key-cap labels (not translated); `joiner` is what sits between two caps: `+` for a
 * chord (Ctrl + Z), `/` for alternatives ([ / ]).
 */
export type ShortcutGroup = "global" | "deviceDetail" | "serialMonitor" | "operatingHours" | "wizard";

export interface Shortcut {
  group: ShortcutGroup;
  keys: string[];
  joiner?: "+" | "/";
  labelKey: string;
}

export const SHORTCUT_GROUPS: ReadonlyArray<{ group: ShortcutGroup; labelKey: string }> = [
  { group: "global", labelKey: "Shortcuts_Group_Global" },
  { group: "deviceDetail", labelKey: "Shortcuts_Group_DeviceDetail" },
  { group: "serialMonitor", labelKey: "Shortcuts_Group_SerialMonitor" },
  { group: "operatingHours", labelKey: "Shortcuts_Group_OperatingHours" },
  { group: "wizard", labelKey: "Shortcuts_Group_Wizard" },
];

export const SHORTCUTS: ReadonlyArray<Shortcut> = [
  // `useHelpHotkey`, `StopAllButton`, `useSpacePlayPause`, `ShortcutsOverlay`.
  { group: "global", keys: ["F1"], labelKey: "Help_Shortcuts_F1" },
  { group: "global", keys: ["?"], labelKey: "Help_Shortcuts_Overlay" },
  { group: "global", keys: ["Esc"], labelKey: "Help_Shortcuts_Esc" },
  { group: "global", keys: ["Space"], labelKey: "Help_Shortcuts_Space" },
  // `useDeviceDetailHotkeys`.
  { group: "deviceDetail", keys: ["1–4"], labelKey: "Help_Shortcuts_DeviceTabs" },
  { group: "deviceDetail", keys: ["[", "]"], joiner: "/", labelKey: "Help_Shortcuts_DeviceNav" },
  // `Toolbar`'s search box (Enter) and `useSerialMonitorHotkeys`.
  { group: "serialMonitor", keys: ["Ctrl", "F"], labelKey: "Help_Shortcuts_SerialSearchFocus" },
  { group: "serialMonitor", keys: ["Enter"], labelKey: "Help_Shortcuts_SerialFind" },
  { group: "serialMonitor", keys: ["F3"], labelKey: "Help_Shortcuts_SerialFindF3" },
  { group: "serialMonitor", keys: ["P"], labelKey: "Help_Shortcuts_SerialPause" },
  { group: "serialMonitor", keys: ["Alt", "L"], labelKey: "Help_Shortcuts_SerialClear" },
  // `ServerPane`.
  { group: "operatingHours", keys: ["Ctrl", "Z"], labelKey: "Help_Shortcuts_CtrlZ" },
  // `WizardFrame`.
  { group: "wizard", keys: ["Alt", "←"], labelKey: "Help_Shortcuts_WizardBack" },
  { group: "wizard", keys: ["Esc"], labelKey: "Help_Shortcuts_WizardLater" },
];
