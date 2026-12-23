/**
 * What each field of an `MT_ST.TXT` line means, by the board type in its first field. A type not
 * listed here keeps neutral labels and is never validated.
 */

export interface MtStField {
  labelKey: string;
  /** `text`: a field of an unknown type — free text. */
  kind: "type" | "id" | "number" | "choice" | "text";
  /** The largest value of a `number` field (the smallest is 0). */
  max?: number;
  options?: readonly string[];
  tooltipKey?: string;
  hint?: "angle" | "raw" | "range";
}

const U8 = 255;
const U12 = 4095;
const U16 = 65535;
const I32 = 2147483647;

const number = (labelKey: string, max: number, more?: Partial<MtStField>): MtStField => ({
  labelKey,
  kind: "number",
  max,
  ...more,
});
const choice = (labelKey: string, options: readonly string[], tooltipKey?: string): MtStField => ({
  labelKey,
  kind: "choice",
  options,
  tooltipKey,
});
const direction = (labelKey: string) => choice(labelKey, ["CW", "CCW"]);

const TYPE: MtStField = { labelKey: "DeviceDetail_MtSt_Field_Board", kind: "type" };
const ID: MtStField = { labelKey: "DeviceDetail_MtSt_Field_Id", kind: "id" };
const SENSOR = choice("DeviceDetail_MtSt_Field_Sensor", ["0", "1"], "DeviceDetail_MtSt_Tip_Sensor");
const RANGE = number("DeviceDetail_MtSt_Field_Range", U16, { hint: "angle" });
const INITIAL = number("DeviceDetail_MtSt_Field_InitialPosition", U12);
const INIT_ORDER = number("DeviceDetail_MtSt_Field_InitOrder", U8);

const AC: readonly MtStField[] = [
  TYPE,
  ID,
  direction("DeviceDetail_MtSt_Field_SensorDirection"),
  RANGE,
  INITIAL,
  number("DeviceDetail_MtSt_Field_GearRatio", U16),
  SENSOR,
];

const SPECS = {
  RC: [TYPE, ID],
  AC,
  BLDC: [
    ...AC.slice(0, 6),
    number("DeviceDetail_MtSt_Field_Count", I32),
    number("DeviceDetail_MtSt_Field_Rpm", U16),
    SENSOR,
  ],
  ZER: [
    TYPE,
    ID,
    direction("DeviceDetail_MtSt_Field_ZerDirection"),
    RANGE,
    INITIAL,
    number("DeviceDetail_MtSt_Field_TargetSpeed", I32),
    number("DeviceDetail_MtSt_Field_AccelCount", I32),
    number("DeviceDetail_MtSt_Field_SensorUnused", U8),
  ],
  AC2: [
    TYPE,
    ID,
    direction("DeviceDetail_MtSt_Field_SensorDirection"),
    number("DeviceDetail_MtSt_Field_Range", U16, { hint: "range" }),
    INITIAL,
    number("DeviceDetail_MtSt_Field_GearMultiplier", U16, { tooltipKey: "DeviceDetail_MtSt_Tip_GearMultiplier" }),
    number("DeviceDetail_MtSt_Field_ReferencePoint", U16, { tooltipKey: "DeviceDetail_MtSt_Tip_ReferencePoint" }),
    number("DeviceDetail_MtSt_Field_LoadRate", U8),
    choice("DeviceDetail_MtSt_Field_Board", ["1", "2"], "DeviceDetail_MtSt_Tip_BoardKind"),
    SENSOR,
  ],
  DXL: [
    TYPE,
    { ...ID, tooltipKey: "DeviceDetail_MtSt_Tip_DxlId" },
    direction("DeviceDetail_MtSt_Field_OriginDirection"),
    RANGE,
    { ...INITIAL, tooltipKey: "DeviceDetail_MtSt_Tip_InitialMotion" },
    number("DeviceDetail_MtSt_Field_OriginRaw", U12, { hint: "raw" }),
    INIT_ORDER,
  ],
  DXL2: [
    TYPE,
    { ...ID, tooltipKey: "DeviceDetail_MtSt_Tip_Dxl2Id" },
    direction("DeviceDetail_MtSt_Field_Direction"),
    number("DeviceDetail_MtSt_Field_Angle", U16, { hint: "angle" }),
    { ...INITIAL, tooltipKey: "DeviceDetail_MtSt_Tip_InitialCommand" },
    choice("DeviceDetail_MtSt_Field_Mode", ["1", "2", "3", "4"]),
    number("DeviceDetail_MtSt_Field_Min", U16, { tooltipKey: "DeviceDetail_MtSt_Tip_Encoder" }),
    number("DeviceDetail_MtSt_Field_RefPosition", U16, { tooltipKey: "DeviceDetail_MtSt_Tip_Encoder" }),
    number("DeviceDetail_MtSt_Field_Max", U16, { tooltipKey: "DeviceDetail_MtSt_Tip_Encoder" }),
    INIT_ORDER,
  ],
} satisfies Record<string, readonly MtStField[]>;

export type MtStType = keyof typeof SPECS;

/** The DXL2 fields (0-based) each mode ignores: 회전방향 2, 각도 3, min 6, ref_position 7, max 8. */
const DXL2_UNUSED_BY_MODE: ReadonlyMap<string, readonly number[]> = new Map([
  ["1", [6, 8]],
  ["2", [2, 3, 7]],
  ["3", [2, 3]],
  ["4", [6, 8]],
]);

/** The known board type of a line, however it is cased or padded (validation flags those). */
export function mtStType(fields: readonly string[]): MtStType | null {
  const type = (fields[0] ?? "").trim().toUpperCase();
  return Object.hasOwn(SPECS, type) ? (type as MtStType) : null;
}

export function typeFields(type: MtStType): readonly MtStField[] {
  return SPECS[type];
}

/** The spec of field `index` on this line; unknown types and surplus fields get neutral ones. */
export function fieldSpec(fields: readonly string[], index: number): MtStField {
  const type = mtStType(fields);
  const known = type ? SPECS[type][index] : undefined;
  if (known) return known;
  if (!type && index === 0) return TYPE;
  if (!type && index === 1) return { ...ID, kind: "text" };
  return { labelKey: "DeviceDetail_MtSt_Field_Extra", kind: "text" };
}

/** Why the board type (or DXL2 mode) ignores this field, as a message key; `null` when it is used. */
export function unusedReasonKey(fields: readonly string[], index: number): string | null {
  const type = mtStType(fields);
  if (type === "ZER" && index === 7) return "DeviceDetail_MtSt_FieldUnusedZer";
  if (type === "DXL2" && DXL2_UNUSED_BY_MODE.get((fields[5] ?? "").trim())?.includes(index)) {
    return "DeviceDetail_MtSt_FieldUnusedMode";
  }
  return null;
}

/** `9000` → `90.00°`; `null` when the field is not a number. */
export function angleHint(value: string): string | null {
  const trimmed = value.trim();
  if (!/^[-+]?\d+(\.\d+)?$/.test(trimmed)) return null;
  return `${(Number(trimmed) / 100).toFixed(2)}°`;
}

/** The `= …` reading shown beside a field's label, if the field has one. */
export function fieldHint(fields: readonly string[], index: number): string | null {
  const { hint } = fieldSpec(fields, index);
  if (!hint) return null;
  const value = (fields[index] ?? "").trim();
  // AC2's 동작범위 is an angle or a length, by its 보드타입 field.
  const boardKind = (fields[8] ?? "").trim();
  if (hint === "angle" || (hint === "range" && boardKind === "1")) {
    const angle = angleHint(value);
    return angle && `= ${angle}`;
  }
  if (!/^\d+$/.test(value)) return null;
  if (hint === "raw") return `= ${((Number(value) / U12) * 360).toFixed(1)}°`;
  return boardKind === "2" ? `= ${Number(value)} mm` : null;
}

/** ↑/↓ on a numeric field: `value + delta` kept in `0..max`; `null` when `value` is not a whole number. */
export function stepValue(value: string, delta: number, max: number): string | null {
  if (!/^\d+$/.test(value)) return null;
  return String(Math.min(Math.max(Number(value) + delta, 0), max));
}
