/** `name` is a placeholder — empty, or the literal English auto-generated default for `id` (e.g. "Device 3", any case/whitespace/leading zeros) that `SavedDevicesEditor`'s "검색 결과로 채우기" can persist into saved-devices.json regardless of the UI's current language. */
function isPlaceholderName(name: string, id: number): boolean {
  const trimmed = name.trim();
  return trimmed === "" || new RegExp(`^Device\\s+0*${id}$`, "i").test(trimmed);
}

/**
 * Device display name: a real, user-entered name is shown verbatim; an empty or
 * auto-generated placeholder renders the localized `Device_DefaultName` instead. Never mutates
 * the stored name — this is a display-only transform.
 */
export function displayDeviceName(
  name: string | null | undefined,
  id: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const value = name ?? "";
  return isPlaceholderName(value, id) ? t("Device_DefaultName", { id }) : value;
}
