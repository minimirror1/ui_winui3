/** Where a DXL2 line's command values land on the encoder, for the preview under the fields. */

const MAX = 4095;
const MID = 2048;

export type Dxl2Mode = "1" | "2" | "3" | "4";
export type Dxl2Warning = "clamped" | "refOutside" | "zeroAngle";

export interface Dxl2Preview {
  /** `null` when the mode field is not 1~4. */
  mode: Dxl2Mode | null;
  /** Encoder values of 명령 0 / 2048 / 4095 and of 초기위치; `null` when they cannot be computed. */
  command0: number | null;
  command2048: number | null;
  command4095: number | null;
  initial: number | null;
  warnings: Dxl2Warning[];
}

const whole = (value: string | undefined): number | null => {
  const trimmed = (value ?? "").trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
};
const clamp = (value: number) => Math.min(Math.max(value, 0), MAX);

export function dxl2Preview(fields: readonly string[]): Dxl2Preview {
  const written = (fields[5] ?? "").trim();
  const mode = ["1", "2", "3", "4"].includes(written) ? (written as Dxl2Mode) : null;
  const preview: Dxl2Preview = {
    mode,
    command0: null,
    command2048: null,
    command4095: null,
    initial: null,
    warnings: [],
  };
  if (!mode) return preview;

  const direction = (fields[2] ?? "").trim();
  const angle = whole(fields[3]);
  const initial = whole(fields[4]);
  const min = whole(fields[6]);
  const ref = whole(fields[7]);
  const max = whole(fields[8]);
  const byAngle = mode === "1" || mode === "4";
  if (byAngle && angle === 0) preview.warnings.push("zeroAngle");

  let p0: number;
  let pm: number | null = null;
  let p4: number;
  if (byAngle) {
    if (angle === null || ref === null || (direction !== "CW" && direction !== "CCW")) return preview;
    const sign = direction === "CW" ? 1 : -1;
    const counts = (angle / 100 / 360) * MAX;
    if (mode === "1") {
      p0 = ref;
      p4 = p0 + sign * Math.trunc(counts);
    } else {
      const half = Math.trunc(counts / 2);
      p0 = ref - sign * half;
      p4 = ref + sign * half;
    }
  } else {
    if (min === null || max === null) return preview;
    if (mode === "3") {
      if (ref === null) return preview;
      pm = ref;
      if (ref < Math.min(min, max) || ref > Math.max(min, max)) preview.warnings.push("refOutside");
    }
    p0 = min;
    p4 = max;
  }
  if ([p0, pm ?? p0, p4].some((point) => point !== clamp(point))) preview.warnings.unshift("clamped");

  const start = clamp(p0);
  const end = clamp(p4);
  const middle = pm === null ? null : clamp(pm);
  const toRaw = (command: number) => {
    if (middle === null) return start + Math.trunc(((end - start) * command) / MAX);
    return command < MID
      ? start + Math.trunc(((middle - start) * command) / MID)
      : middle + Math.trunc(((end - middle) * (command - MID)) / (MAX - MID));
  };
  preview.command0 = toRaw(0);
  preview.command2048 = toRaw(MID);
  preview.command4095 = toRaw(MAX);
  preview.initial = initial === null || initial > MAX ? null : toRaw(initial);
  return preview;
}
