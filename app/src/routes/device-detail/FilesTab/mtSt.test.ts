import { describe, expect, it } from "vitest";
import { isMtStPath, lineCount, lineIndexAt, lineText, replaceField, splitFields } from "./mtSt";
import { dxl2Preview } from "./mtStDxl2";
import { angleHint, fieldHint, fieldSpec, mtStType, stepValue, typeFields, unusedReasonKey, type MtStType } from "./mtStSpec";
import { checkLine, invalidLines } from "./mtStValidate";

describe("mtSt helpers", () => {
  it("recognizes Setting/MT_ST.TXT in any case and with either separator", () => {
    for (const path of ["Setting/MT_ST.TXT", "setting/mt_st.txt", "Setting\\MT_ST.TXT", "/Setting/MT_ST.TXT"]) {
      expect(isMtStPath(path)).toBe(true);
    }
    for (const path of ["Setting/MT_SC.TXT", "MT_ST.TXT", "Other/MT_ST.TXT", "Setting/MT_ST.TXT.bak", null]) {
      expect(isMtStPath(path)).toBe(false);
    }
  });

  it("replaces one field of one line and leaves everything else byte-for-byte", () => {
    const content = "AC2,2.5,CCW,1200\r\nDXL2,4.7,CW,9000,715,3,2283,2053,1928,1\r\n\r\nlast";
    expect(replaceField(content, 1, 4, "800")).toBe(
      "AC2,2.5,CCW,1200\r\nDXL2,4.7,CW,9000,800,3,2283,2053,1928,1\r\n\r\nlast",
    );
    const lf = "a,b\n c , d \n";
    expect(replaceField(lf, 1, 0, " x ")).toBe("a,b\n x , d \n");
  });

  it("strips commas and line breaks from a field value so columns cannot shift", () => {
    expect(replaceField("a,b,c", 0, 1, "1,2\n3")).toBe("a,123,c");
  });

  it("never creates fields or lines that are not there", () => {
    expect(replaceField("a,b", 0, 5, "x")).toBe("a,b");
    expect(replaceField("a,b", 3, 0, "x")).toBe("a,b");
    expect(replaceField("a,b\n\n", 1, 0, "x")).toBe("a,b\n\n");
  });

  it("keeps fields past the tenth", () => {
    const line = "DXL2,1,CW,0,0,1,0,0,0,1,extra,more";
    expect(splitFields(line)).toHaveLength(12);
    expect(replaceField(line, 0, 11, "MORE")).toBe("DXL2,1,CW,0,0,1,0,0,0,1,extra,MORE");
  });

  it("counts lines the way the textarea shows them", () => {
    const content = "a\r\nb\rc\nd";
    expect(lineCount(content)).toBe(4);
    expect(lineText(content, 2)).toBe("c");
    expect(lineIndexAt("a\nb\nc", 0)).toBe(0);
    expect(lineIndexAt("a\nb\nc", 2)).toBe(1);
    expect(lineIndexAt("a\nb\nc", 99)).toBe(2);
  });
});

/** One well-formed line per type. */
const GOOD: Record<MtStType, string> = {
  RC: "RC,1.2",
  AC: "AC,1.2,CW,9000,2048,100,1",
  BLDC: "BLDC,1.2,CCW,9000,2048,100,2147483647,65535,0",
  ZER: "ZER,1.2,CW,9000,2048,2147483647,0,0",
  AC2: "AC2,2.5,CCW,1200,0,50,2048,199,1,0",
  DXL: "DXL,3.2,CW,9000,2048,1024,1",
  DXL2: "DXL2,4.7,CW,9000,715,3,2283,2053,1928,1",
};

const keys = (line: string) => (checkLine(line) ?? []).map((issue) => issue.key.replace("DeviceDetail_MtSt_Check_", ""));

describe("mtSt field specs", () => {
  it("has each type's field count and labels", () => {
    const names = (type: MtStType) =>
      typeFields(type).map((spec) => spec.labelKey.replace("DeviceDetail_MtSt_Field_", ""));
    expect(names("RC")).toEqual(["Board", "Id"]);
    expect(names("AC")).toEqual(["Board", "Id", "SensorDirection", "Range", "InitialPosition", "GearRatio", "Sensor"]);
    expect(names("BLDC")).toEqual([...names("AC").slice(0, 6), "Count", "Rpm", "Sensor"]);
    expect(names("ZER")).toEqual([
      "Board", "Id", "ZerDirection", "Range", "InitialPosition", "TargetSpeed", "AccelCount", "SensorUnused",
    ]);
    expect(names("AC2")).toEqual([
      "Board", "Id", "SensorDirection", "Range", "InitialPosition", "GearMultiplier", "ReferencePoint", "LoadRate",
      "Board", "Sensor",
    ]);
    expect(names("DXL")).toEqual([
      "Board", "Id", "OriginDirection", "Range", "InitialPosition", "OriginRaw", "InitOrder",
    ]);
    expect(names("DXL2")).toEqual([
      "Board", "Id", "Direction", "Angle", "InitialPosition", "Mode", "Min", "RefPosition", "Max", "InitOrder",
    ]);
  });

  it("detects the type however it is cased or padded, and gives unknown types neutral fields", () => {
    expect(mtStType(splitFields(" dxl2 ,1.1"))).toBe("DXL2");
    expect(mtStType(splitFields("XYZ,1.1"))).toBeNull();
    expect(mtStType(splitFields("toString,1.1"))).toBeNull();
    expect(mtStType([])).toBeNull();
    const unknown = splitFields("XYZ,1,2");
    expect([0, 1, 2].map((index) => fieldSpec(unknown, index).labelKey.replace("DeviceDetail_MtSt_Field_", ""))).toEqual(
      ["Board", "Id", "Extra"],
    );
  });

  it("marks the DXL2 fields its mode ignores, and ZER's 8th", () => {
    const unused = (line: string) =>
      splitFields(line).flatMap((_, index) => (unusedReasonKey(splitFields(line), index) ? [index + 1] : []));
    const dxl2 = (mode: string) => `DXL2,1.1,CW,0,0,${mode},0,0,0,1`;
    expect(unused(dxl2("1"))).toEqual([7, 9]);
    expect(unused(dxl2("2"))).toEqual([3, 4, 8]);
    expect(unused(dxl2(" 3 "))).toEqual([3, 4]);
    expect(unused(dxl2("4"))).toEqual([7, 9]);
    expect(unused(dxl2("5"))).toEqual([]);
    expect(unused(dxl2(""))).toEqual([]);
    expect(unused(dxl2("toString"))).toEqual([]);
    expect(unused(GOOD.ZER)).toEqual([8]);
    expect(unused(GOOD.AC2)).toEqual([]);
  });

  it("formats the angle, DXL raw and AC2 mm hints", () => {
    expect(angleHint("9000")).toBe("90.00°");
    expect(angleHint(" 1234 ")).toBe("12.34°");
    expect(angleHint("CW")).toBeNull();
    expect(angleHint("")).toBeNull();
    expect(fieldHint(splitFields(GOOD.DXL), 3)).toBe("= 90.00°");
    expect(fieldHint(splitFields(GOOD.DXL), 5)).toBe("= 90.0°");
    const ac2 = (kind: string) => splitFields(`AC2,1.1,CW,1200,0,50,0,0,${kind},0`);
    expect(fieldHint(ac2("1"), 3)).toBe("= 12.00°");
    expect(fieldHint(ac2("2"), 3)).toBe("= 1200 mm");
    expect(fieldHint(ac2("3"), 3)).toBeNull();
  });

  it("steps whole numbers only, within 0..max", () => {
    expect(stepValue("5", 1, 255)).toBe("6");
    expect(stepValue("5", -10, 255)).toBe("0");
    expect(stepValue("250", 10, 255)).toBe("255");
    for (const value of ["", "-1", "1.5", " 5", "CW"]) expect(stepValue(value, 1, 255)).toBeNull();
  });
});

describe("mtSt validation", () => {
  it.each(Object.entries(GOOD))("accepts a well-formed %s line and rejects a wrong count", (_type, line) => {
    expect(checkLine(line)).toEqual([]);
    expect(keys(`${line},1`)).toContain("Count");
    expect(keys(line.slice(0, line.lastIndexOf(",")))).toEqual(["Count"]);
  });

  it("does not check blank lines or unknown types", () => {
    for (const line of ["", "   ", "XYZ,a b,,", ",,,", "HELLO"]) expect(checkLine(line)).toBeNull();
  });

  it("flags whitespace anywhere, lower case and empty fields", () => {
    for (const line of [" RC,1.2", "RC,1.2 ", "RC, 1.2", "RC,1.2\t"]) expect(keys(line)).toEqual(["Space"]);
    expect(keys("rc,1.2")).toEqual(["TypeCase"]);
    expect(keys("AC,1.2,cw,9000,2048,100,1")).toEqual(["Direction"]);
    expect(keys("AC,1.2,CW,,2048,100,1")).toEqual(["Empty"]);
    expect(keys("RC,1.2,")).toEqual(["Count", "Empty"]);
  });

  it("takes a decimal point in the ID only", () => {
    expect(keys("RC,12")).toEqual(["Id"]);
    expect(keys("RC,1.2.3")).toEqual(["Id"]);
    expect(keys("AC,1.2,CW,90.5,2048,100,1")).toEqual(["Decimal"]);
    expect(keys("AC,1.2,CW,9000,2048,100,1.0")).toEqual(["Decimal"]);
    expect(keys("AC,1.2,CW,-1,2048,100,1")).toEqual(["Integer"]);
  });

  it("holds choices and ranges to their limits", () => {
    expect(keys("AC,1.2,CW,65536,4096,65536,2")).toEqual(["Range", "Range", "Range", "Option"]);
    expect(keys("BLDC,1.2,CW,0,0,0,2147483648,65536,0")).toEqual(["Range", "Range"]);
    expect(keys("ZER,1.2,CW,0,0,0,2147483648,256")).toEqual(["Range", "Range"]);
    expect(keys("AC2,1.2,CW,0,0,0,0,256,3,0")).toEqual(["Range", "Option"]);
    expect(keys("DXL,1.2,CW,0,4096,4096,256")).toEqual(["Range", "Range", "Range"]);
    expect(keys("DXL2,1.1,CW,0,0,5,65535,65535,65535,255")).toEqual(["Option"]);
    expect(keys("DXL2,1.1,CW,0,0,1,0,65536,0,256")).toEqual(["Range", "Range"]);
  });

  it("limits the DXL2 motor number to 1~30, DXL2 only", () => {
    const dxl2 = (id: string) => keys(`DXL2,${id},CW,0,0,1,0,0,0,1`);
    expect(dxl2("4.1")).toEqual([]);
    expect(dxl2("4.30")).toEqual([]);
    expect(dxl2("4.0")).toEqual(["Motor"]);
    expect(dxl2("4.31")).toEqual(["Motor"]);
    expect(keys("DXL,4.31,CW,0,0,0,0")).toEqual([]);
  });

  it("lets an unused field hold a non-zero integer, but still wants CW/CCW in DXL2 modes 2 and 3", () => {
    expect(checkLine("DXL2,1.1,CW,9000,0,2,1,2053,3,1")).toEqual([]);
    expect(checkLine("ZER,1.2,CW,0,0,0,0,7")).toEqual([]);
    expect(keys("DXL2,1.1,0,0,0,2,1,0,3,1")).toEqual(["Direction"]);
  });

  it("counts the lines of the file that have errors", () => {
    const file = [GOOD.RC, "rc,1.2", "", "unknown,,", "AC,1", GOOD.DXL2].join("\r\n");
    expect(invalidLines(file)).toEqual([1, 4]);
  });
});

describe("DXL2 mapping preview", () => {
  const map = (line: string) => {
    const p = dxl2Preview(splitFields(line));
    return [p.command0, p.command2048, p.command4095, p.initial];
  };

  it.each([
    ["mode 1", "DXL2,4.1,CCW,550,0,1,0,1806,0,0", [1806, 1775, 1744, 1806]],
    ["mode 2", "DXL2,1.1,CW,0,0,2,1000,0,3000,0", [1000, 2000, 3000, 1000]],
    ["mode 3", "DXL2,4.7,CCW,10,2048,3,1742,1926,2190,0", [1742, 1926, 2190, 1926]],
    ["mode 4", "DXL2,4.5,CCW,2500,2048,4,1830,2123,2230,0", [2265, 2123, 1981, 2123]],
  ])("maps %s", (_mode, line, expected) => {
    expect(map(line)).toEqual(expected);
    expect(dxl2Preview(splitFields(line)).warnings).toEqual([]);
  });

  it("computes nothing from a missing or malformed value", () => {
    const none = [null, null, null, null];
    expect(map("DXL2,4.7")).toEqual(none);
    expect(map("DXL2,4.7,CW,9000,0,5,0,0,0,1")).toEqual(none);
    expect(map("DXL2,4.7,cw,9000,0,1,0,2048,0,1")).toEqual(none);
    expect(map("DXL2,4.7,CW,x,0,4,0,2048,0,1")).toEqual(none);
    expect(map("DXL2,4.7,CW,0,0,2,,0,3000,1")).toEqual(none);
    expect(map("DXL2,4.7,CW,0,x,2,1000,0,3000,1")).toEqual([1000, 2000, 3000, null]);
  });

  it("warns about clipping, a ref outside min~max, and a zero angle", () => {
    const warnings = (line: string) => dxl2Preview(splitFields(line)).warnings;
    expect(warnings("DXL2,1.1,CW,36000,0,1,0,100,0,0")).toEqual(["clamped"]);
    expect(map("DXL2,1.1,CW,36000,0,1,0,100,0,0")[2]).toBe(4095);
    expect(warnings("DXL2,1.1,CW,0,0,2,0,0,5000,0")).toEqual(["clamped"]);
    expect(warnings("DXL2,1.1,CW,0,0,3,1000,500,3000,0")).toEqual(["refOutside"]);
    expect(warnings("DXL2,1.1,CW,0,0,3,3000,2000,1000,0")).toEqual([]);
    expect(warnings("DXL2,1.1,CW,0,0,4,0,2048,0,0")).toEqual(["zeroAngle"]);
  });
});
