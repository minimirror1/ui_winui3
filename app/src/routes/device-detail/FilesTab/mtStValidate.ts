/** Format checks of `MT_ST.TXT` lines. They only report; they never change or block anything. */
import { splitFields, splitLines } from "./mtSt";
import { mtStType, typeFields, type MtStField, type MtStType } from "./mtStSpec";

export interface MtStIssue {
  key: string;
  params?: Record<string, string | number>;
  /** The label of the field the message names. */
  labelKey?: string;
  /** The 0-based fields to mark. */
  fields: number[];
}

/** The message a field's value earns, if any. */
function valueIssueKey(spec: MtStField, value: string, type: MtStType): string | null {
  if (value === "") return "DeviceDetail_MtSt_Check_Empty";
  if (spec.kind === "id") {
    if (!/^\d+\.\d+$/.test(value)) return "DeviceDetail_MtSt_Check_Id";
    const motor = Number(value.split(".")[1]);
    return type === "DXL2" && (motor < 1 || motor > 30) ? "DeviceDetail_MtSt_Check_Motor" : null;
  }
  if (/^\d*\.\d*$/.test(value)) return "DeviceDetail_MtSt_Check_Decimal";
  if (spec.options) {
    if (spec.options.includes(value)) return null;
    return spec.options[0] === "CW" ? "DeviceDetail_MtSt_Check_Direction" : "DeviceDetail_MtSt_Check_Option";
  }
  if (!/^\d+$/.test(value)) return "DeviceDetail_MtSt_Check_Integer";
  return Number(value) > (spec.max ?? 0) ? "DeviceDetail_MtSt_Check_Range" : null;
}

/** The problems of one line; `null` for a blank line or an unknown board type, which are not checked. */
export function checkLine(line: string): MtStIssue[] | null {
  const fields = splitFields(line);
  const type = mtStType(fields);
  if (!type) return null;
  const specs = typeFields(type);
  const issues: MtStIssue[] = [];

  if (fields.length !== specs.length) {
    issues.push({
      key: "DeviceDetail_MtSt_Check_Count",
      params: { expected: specs.length, actual: fields.length },
      fields: fields.map((_, index) => index).slice(specs.length),
    });
  }
  const spaced = fields.flatMap((field, index) => (/\s/.test(field) ? [index] : []));
  if (spaced.length > 0) issues.push({ key: "DeviceDetail_MtSt_Check_Space", fields: spaced });
  const written = (fields[0] ?? "").trim();
  if (written !== type) issues.push({ key: "DeviceDetail_MtSt_Check_TypeCase", fields: [0] });

  // Unused fields are checked like the rest: any well-formed value passes, 0 is only the advice.
  fields.forEach((field, index) => {
    const spec = specs[index];
    if (index === 0) return;
    const value = field.trim();
    if (!spec) {
      if (value === "") {
        issues.push({
          key: "DeviceDetail_MtSt_Check_Empty",
          params: { n: index + 1 },
          labelKey: "DeviceDetail_MtSt_Field_Extra",
          fields: [index],
        });
      }
      return;
    }
    const key = valueIssueKey(spec, value, type);
    if (!key) return;
    issues.push({
      key,
      params: { n: index + 1, max: spec.max ?? 0, options: spec.options?.join(", ") ?? "" },
      labelKey: spec.labelKey,
      fields: [index],
    });
  });
  return issues;
}

/** The 0-based indices of the lines with at least one problem. */
export function invalidLines(content: string): number[] {
  return splitLines(content).flatMap((line, index) => (checkLine(line.text)?.length ? [index] : []));
}
