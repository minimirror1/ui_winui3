import { describe, expect, it } from "vitest";
import {
  angleHint,
  isDxl2Mode3,
  isFieldUnused,
  isMtStPath,
  lineCount,
  lineIndexAt,
  lineText,
  replaceField,
  splitFields,
} from "./mtSt";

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

  it("marks only 회전방향/각도 unused, and only on DXL2 lines", () => {
    const dxl = splitFields(" dxl2 ,4.7,CW,9000,715,3");
    expect([0, 1, 2, 3, 4, 5].filter((field) => isFieldUnused(dxl, field))).toEqual([2, 3]);
    const ac = splitFields("AC2,2.5,CCW,1200,0,50");
    expect([0, 1, 2, 3, 4, 5].some((field) => isFieldUnused(ac, field))).toBe(false);
  });

  it("notes DXL2 mode 3 only", () => {
    expect(isDxl2Mode3(splitFields("DXL2,4.7,CW,9000,715, 3 ,1,2,3,1"))).toBe(true);
    expect(isDxl2Mode3(splitFields("DXL2,4.1,CCW,550,0,1,0,1770,0,1"))).toBe(false);
    expect(isDxl2Mode3(splitFields("AC2,2.5,CCW,1200,0,3"))).toBe(false);
    expect(isDxl2Mode3(splitFields("DXL2,4.7"))).toBe(false);
  });

  it("formats the angle hint as value / 100", () => {
    expect(angleHint("9000")).toBe("90.00°");
    expect(angleHint(" 1234 ")).toBe("12.34°");
    expect(angleHint("CW")).toBeNull();
    expect(angleHint("")).toBeNull();
  });
});
