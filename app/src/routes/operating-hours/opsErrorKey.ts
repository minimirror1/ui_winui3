/** Maps a stable `OperatingHoursLoadResultDto.code` to its i18n key; `null` falls back to the raw message. */
export function opsErrorKey(code: string | null): string | null {
  switch (code) {
    case "store_not_selected":
      return "OperatingHours_Error_StoreNotSelected";
    default:
      return null;
  }
}
