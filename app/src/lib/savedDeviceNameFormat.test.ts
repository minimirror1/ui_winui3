import { describe, expect, it } from "vitest";
import {
  isStructuredName,
  joinNameParts,
  missingNameParts,
  parseStructuredName,
  prefillNameParts,
  sanitizeNamePart,
  savedListAttention,
} from "./savedDeviceNameFormat";
import type { SavedDeviceListDto } from "@/ipc/SavedDeviceListDto";

const t = (key: string, options?: Record<string, unknown>) =>
  key === "Device_DefaultName" ? `장치 ${options?.id}` : key;

function list(...names: string[]): SavedDeviceListDto {
  return {
    version: 1,
    savedAt: "2026-10-09T03:12:45Z",
    devices: names.map((name, index) => ({ id: index + 1, name, note: null })),
  };
}

describe("parseStructuredName", () => {
  it("splits a_b_c into trimmed parts", () => {
    expect(parseStructuredName("a_b_c")).toEqual({ objet: "a", number: "b", location: "c" });
    expect(parseStructuredName(" Big Bear _ 01 _Main Hall ")).toEqual({
      objet: "Big Bear",
      number: "01",
      location: "Main Hall",
    });
  });

  it.each([[""], ["Device 1"], ["a"], ["a_b"], ["a_b_c_d"], ["a__c"], ["_b_c"], ["a_b_"], ["a_ _c"]])(
    "rejects %j",
    (name) => {
      expect(parseStructuredName(name)).toBeNull();
      expect(isStructuredName(name)).toBe(false);
    },
  );
});

describe("joinNameParts / sanitizeNamePart / missingNameParts", () => {
  it("joins trimmed parts with _", () => {
    expect(joinNameParts({ objet: " Bear ", number: "01", location: " Hall B" })).toBe("Bear_01_Hall B");
  });

  it("round-trips through parse", () => {
    const parts = { objet: "Deer", number: "2", location: "Gate" };
    expect(parseStructuredName(joinNameParts(parts))).toEqual(parts);
  });

  it("strips every _ but keeps spaces", () => {
    expect(sanitizeNamePart("Big_Bear__ 2_")).toBe("BigBear 2");
    expect(sanitizeNamePart(" Hall ")).toBe(" Hall ");
  });

  it("lists the fields that are empty after trimming", () => {
    expect(missingNameParts({ objet: "a", number: "  ", location: "" })).toEqual(["number", "location"]);
    expect(missingNameParts({ objet: "a", number: "b", location: "c" })).toEqual([]);
  });
});

describe("prefillNameParts", () => {
  it.each([
    ["Bear_01_Hall", ["Bear", "01", "Hall"], false],
    ["", ["", "", ""], false],
    ["Device 4", ["", "", ""], false],
    ["device 04", ["", "", ""], false],
    ["장치 4", ["", "", ""], false],
    ["Front Door", ["Front Door", "", ""], true],
    ["Bear_01", ["Bear", "01", ""], true],
    ["Bear_01_Hall_B_2", ["Bear", "01", "Hall B 2"], true],
    ["Bear__Hall", ["Bear", "", "Hall"], true],
    ["Bear_01_Hall_", ["Bear", "01", "Hall"], true],
  ])("%j → %j (needsReview %s)", (name, [objet, number, location], needsReview) => {
    expect(prefillNameParts(name, 4, t)).toEqual({ parts: { objet, number, location }, needsReview });
  });
});

describe("savedListAttention", () => {
  it("stays quiet until loaded and on a load error", () => {
    expect(savedListAttention({ loaded: false, loadError: null, list: null }, t)).toBe("none");
    expect(savedListAttention({ loaded: true, loadError: "boom", list: null }, t)).toBe("none");
  });

  it("asks for a list when there is none or it is empty", () => {
    expect(savedListAttention({ loaded: true, loadError: null, list: null }, t)).toBe("missingList");
    expect(savedListAttention({ loaded: true, loadError: null, list: list() }, t)).toBe("missingList");
  });

  it.each([["Device 2"], ["장치 2"], ["Front Door"], ["Bear_01"], ["a_b_c_d"], ["a__c"]])(
    "flags a list holding %j",
    (bad) => {
      expect(savedListAttention({ loaded: true, loadError: null, list: list("Bear_01_Hall", bad) }, t)).toBe(
        "unstructuredNames",
      );
    },
  );

  it("is calm when every name follows the rule", () => {
    expect(
      savedListAttention({ loaded: true, loadError: null, list: list("Bear_01_Hall", "Deer 2_02_Main Gate") }, t),
    ).toBe("none");
  });
});
