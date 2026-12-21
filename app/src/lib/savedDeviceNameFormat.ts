import { isPlaceholderName } from "@/lib/deviceName";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The saved-list device naming rule: `오브제이름_넘버_배치위치` — exactly three `_`-separated parts,
 * each non-empty after trimming. Spaces inside a part are fine; `_` inside a part is not (it would
 * make the split ambiguous), so the editor strips it from what is typed.
 */
export interface DeviceNameParts {
  objet: string;
  number: string;
  location: string;
}

export const NAME_PART_SEPARATOR = "_";

export const EMPTY_NAME_PARTS: DeviceNameParts = { objet: "", number: "", location: "" };

/** The three parts of a name that follows the rule (trimmed), or `null` when it does not. */
export function parseStructuredName(name: string): DeviceNameParts | null {
  const parts = name.split(NAME_PART_SEPARATOR).map((part) => part.trim());
  if (parts.length !== 3 || parts.some((part) => part === "")) {
    return null;
  }
  const [objet, number, location] = parts;
  return { objet, number, location };
}

export function isStructuredName(name: string): boolean {
  return parseStructuredName(name) !== null;
}

/** What one field may hold: anything but the separator. Not trimmed — the user may be mid-word. */
export function sanitizeNamePart(value: string): string {
  return value.split(NAME_PART_SEPARATOR).join("");
}

export function joinNameParts(parts: DeviceNameParts): string {
  return [parts.objet, parts.number, parts.location].map((part) => part.trim()).join(NAME_PART_SEPARATOR);
}

/** Which of the three fields are empty after trimming. */
export function missingNameParts(parts: DeviceNameParts): (keyof DeviceNameParts)[] {
  return (Object.keys(EMPTY_NAME_PARTS) as (keyof DeviceNameParts)[]).filter(
    (key) => parts[key].trim() === "",
  );
}

/**
 * Seeds the three editor fields from a stored (or live) name. A rule-following name splits cleanly;
 * a placeholder ("Device N", "장치 N", empty) gives three empty fields; any other legacy name is
 * spread best-effort — 1 part → 오브제이름, 2 → 오브제이름/넘버, more than 3 → first, second, rest
 * joined with a space — and `needsReview` asks the user to check the result.
 */
export function prefillNameParts(
  name: string,
  id: number,
  t: Translate,
): { parts: DeviceNameParts; needsReview: boolean } {
  const structured = parseStructuredName(name);
  if (structured) {
    return { parts: structured, needsReview: false };
  }
  if (isPlaceholderName(name, id, t)) {
    return { parts: { ...EMPTY_NAME_PARTS }, needsReview: false };
  }
  const raw = name.split(NAME_PART_SEPARATOR).map((part) => part.trim());
  // Exactly three slots with a blank one ("a__c") keeps its positions; otherwise blanks are noise.
  const parts = raw.length === 3 ? raw : raw.filter((part) => part !== "");
  const [objet = "", number = "", ...rest] = parts;
  return { parts: { objet, number, location: rest.join(" ") }, needsReview: true };
}

export type SavedListAttention = "none" | "missingList" | "unstructuredNames";

/**
 * Whether the dashboard should draw attention to 저장 목록 편집: nothing until the saved list has
 * loaded (no flash) and nothing on a load error (that notice has its own edit button); otherwise
 * `missingList` when there is no list or it is empty, `unstructuredNames` when any saved name is a
 * placeholder or breaks the three-part rule.
 */
export function savedListAttention(
  state: { loaded: boolean; loadError: string | null; list: SavedDeviceListDto | null },
  t: Translate,
): SavedListAttention {
  if (!state.loaded || state.loadError) {
    return "none";
  }
  if (!state.list || state.list.devices.length === 0) {
    return "missingList";
  }
  const unstructured = state.list.devices.some(
    (device) => isPlaceholderName(device.name, device.id, t) || !isStructuredName(device.name),
  );
  return unstructured ? "unstructuredNames" : "none";
}
